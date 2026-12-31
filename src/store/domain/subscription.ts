import type { Message, UnreadChannel } from '@traptitech/traq'
import {
  ChannelSubscribeLevel,
  ThreadSubscribeLevel,
  ThreadSubscriptionDefaultLevel
} from '@traptitech/traq'

import { computed, ref, watch } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createMutex } from '/@/lib/basic/async'
import { checkBadgeAPISupport } from '/@/lib/dom/browser'
import { detectMentionOfMe } from '/@/lib/markdown/detector'
import { removeNotification } from '/@/lib/notification/notification'
import { wsListener } from '/@/lib/websocket'
import { useChannelsStore } from '/@/store/entities/channels'
import { messageMitt } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import type {
  ChannelId,
  DMChannelId,
  ThreadChannelId
} from '/@/types/entity-ids'

import { useMeStore } from './me'
import { useViewStatesStore } from './viewStates'

export type UnreadChannelState = Pick<
  UnreadChannel,
  | 'channelId'
  | 'count'
  | 'noticeable'
  | 'since'
  | 'updatedAt'
  | 'oldestMessageId'
>

const isBadgingAPISupported = checkBadgeAPISupport()

const updateBadge = async (
  unreadChannelsMap: Map<ChannelId, UnreadChannelState>
) => {
  if (!isBadgingAPISupported) return

  const unreadCount = [...unreadChannelsMap.values()].reduce(
    (acc, current) => acc + current.count,
    0
  )
  if (unreadCount > 0) {
    await navigator.setAppBadge(unreadCount)
  } else {
    await navigator.clearAppBadge()
  }
}

const useSubscriptionStorePinia = defineStore('domain/subscription', () => {
  const channelsStore = useChannelsStore()
  const threadsStore = useThreadsStore()
  const meStore = useMeStore()
  const viewStatesStore = useViewStatesStore()

  const unreadChannelsMap = ref(
    new Map<ChannelId | DMChannelId, UnreadChannelState>()
  )

  // 既読化した時点で、それ以前に開始した非同期の未読判定を破棄する。
  const pendingUnread = new Map<ChannelId, { count: number }>()
  watch(
    () => Array.from(viewStatesStore.monitoringChannels.value),
    ids => {
      for (const id of ids) pendingUnread.delete(id)
    },
    { flush: 'sync' }
  )

  const unreadChannelsMapFetched = ref(false)

  const unreadChannelsMapInitialFetchPromise = useTrueChangedPromise(
    unreadChannelsMapFetched
  )

  const setUnreadChannelsMap = (
    newUnreadChannelsMap: Map<ChannelId, UnreadChannelState>
  ) => {
    pendingUnread.clear()
    unreadChannelsMap.value = newUnreadChannelsMap
    unreadChannelsMapFetched.value = true
    updateBadge(unreadChannelsMap.value)
  }

  const upsertUnreadChannel = (
    message: Readonly<Message>,
    noticeable: boolean
  ) => {
    if (unreadChannelsMap.value.has(message.channelId)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const oldUnreadChannel = unreadChannelsMap.value.get(message.channelId)!
      unreadChannelsMap.value.set(message.channelId, {
        ...oldUnreadChannel,
        count: oldUnreadChannel.count + 1,
        noticeable: oldUnreadChannel.noticeable || noticeable,
        ...(Date.parse(message.createdAt) < Date.parse(oldUnreadChannel.since)
          ? { since: message.createdAt, oldestMessageId: message.id }
          : {}),
        updatedAt:
          Date.parse(message.createdAt) > Date.parse(oldUnreadChannel.updatedAt)
            ? message.createdAt
            : oldUnreadChannel.updatedAt
      })
    } else {
      unreadChannelsMap.value.set(message.channelId, {
        channelId: message.channelId,
        count: 1,
        noticeable,
        since: message.createdAt,
        updatedAt: message.createdAt,
        oldestMessageId: message.id
      })
    }
    updateBadge(unreadChannelsMap.value)
  }

  /**
   * 既読になったイベントを受け取ったときに利用
   */
  const deleteUnreadChannel = (channelId: ChannelId) => {
    pendingUnread.delete(channelId)
    unreadChannelsMap.value.delete(channelId)
    updateBadge(unreadChannelsMap.value)
    removeNotification(channelId)
  }

  /**
   * 既読にするときに利用
   */
  const deleteUnreadChannelWithSend = async (channelId: ChannelId) => {
    pendingUnread.delete(channelId)
    // 未読を取得していないと未読を表示できないため (また既読にできないため)
    await unreadChannelsMapInitialFetchPromise

    const isUnreadChannel = unreadChannelsMap.value.has(channelId)
    if (isUnreadChannel) {
      // チャンネルを既読にする
      // (サーバーから削除すればwsから変更を受け取ることでローカルも変更される)
      apis.readChannel(channelId)
      // ただし他端末で閲覧中の場合は未読に追加されないので
      // 既読イベントが送信されてこないのでローカルでも既読にする
      deleteUnreadChannel(channelId)
    }
  }

  const fetchUnreadChannels = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    if (!ignoreCache && unreadChannelsMapFetched.value) return

    const { data } = await apis.getMyUnreadChannels()
    setUnreadChannelsMap(
      new Map(
        data.map(unreadChannel => [unreadChannel.channelId, unreadChannel])
      )
    )
  }

  const subscriptionMap = ref(new Map<ChannelId, ChannelSubscribeLevel>())
  const subscriptionMapFetched = ref(false)

  const subscribedChannels = computed(
    () =>
      new Set(
        [...subscriptionMap.value.entries()]
          .filter(
            ([id, level]) =>
              channelsStore.channelsMap.value.has(id) &&
              level !== ChannelSubscribeLevel.none
          )
          .map(([id]) => id)
      )
  )

  const isChannelSubscribed = (channelId: ChannelId) =>
    getSubscriptionLevel(channelId) !== ChannelSubscribeLevel.none

  let pendingSubscriptions: Promise<void> | undefined
  const fetchSubscriptions = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    if (!ignoreCache && subscriptionMapFetched.value) return

    const request = apis.getMyChannelSubscriptions().then(({ data }) => {
      if (request !== pendingSubscriptions) return
      subscriptionMap.value = new Map(data.map(s => [s.channelId, s.level]))
      subscriptionMapFetched.value = true
    })
    pendingSubscriptions = request
    try {
      await request
    } finally {
      if (pendingSubscriptions === request) pendingSubscriptions = undefined
    }
  }

  const getSubscriptionLevel = (channelId: ChannelId) =>
    subscriptionMap.value.get(channelId) ?? ChannelSubscribeLevel.none

  /**
   * WARNING: store の書き換えのみを行い API リクエストは飛ばさないので，
   * `useChannelSubscriptionState` composable 以外で呼び出さないこと．
   *
   * 通知設定を変更したいときは `useChannelSubscriptionState` の
   * `changeSubscriptionLevel` を利用する．
   */
  const changeSubscriptionLevel = (
    channelId: ChannelId,
    subscriptionLevel: ChannelSubscribeLevel
  ) => {
    subscriptionMap.value.set(channelId, subscriptionLevel)
  }

  const threadSubscriptionMap = ref(
    new Map<ThreadChannelId, ThreadSubscribeLevel>()
  )
  const threadSubscriptionLoadState = ref<'loading' | 'ready' | 'error'>(
    'loading'
  )
  const individuallyLoadedThreadIds = ref(new Set<ThreadChannelId>())
  const savingThreadSubscriptions = ref(new Set<ThreadChannelId>())
  const threadSubscriptionRequests = createMutex()

  const fetchThreadSubscriptions = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    await threadSubscriptionRequests.lock()
    try {
      if (threadSubscriptionLoadState.value === 'ready') {
        if (!ignoreCache) return
      } else {
        threadSubscriptionLoadState.value = 'loading'
      }
      const res = await apis.getMyThreadSubscriptions()
      threadSubscriptionMap.value = new Map(
        res.data.map(s => [s.channelId, s.level])
      )
      threadSubscriptionLoadState.value = 'ready'
      individuallyLoadedThreadIds.value.clear()
    } catch {
      if (threadSubscriptionLoadState.value !== 'ready') {
        threadSubscriptionLoadState.value = 'error'
      }
    } finally {
      threadSubscriptionRequests.unlock()
    }
  }

  const getThreadSubscriptionLevel = (channelId: ThreadChannelId) =>
    threadSubscriptionMap.value.get(channelId) ?? ThreadSubscribeLevel.inherit

  const isThreadSubscriptionLoaded = (channelId: ThreadChannelId) =>
    threadSubscriptionLoadState.value === 'ready' ||
    individuallyLoadedThreadIds.value.has(channelId)

  const setThreadSubscriptionLevel = (
    channelId: ThreadChannelId,
    level: ThreadSubscribeLevel
  ) => {
    if (level === ThreadSubscribeLevel.inherit) {
      threadSubscriptionMap.value.delete(channelId)
    } else {
      threadSubscriptionMap.value.set(channelId, level)
    }
  }

  const fetchThreadSubscription = async (channelId: ThreadChannelId) => {
    await threadSubscriptionRequests.lock()
    try {
      const { data } = await apis.getMyThreadSubscription(channelId)
      setThreadSubscriptionLevel(channelId, data.level)
      if (threadSubscriptionLoadState.value !== 'ready') {
        individuallyLoadedThreadIds.value.add(channelId)
      }
    } finally {
      threadSubscriptionRequests.unlock()
    }
  }

  const saveThreadSubscriptionLevel = async (
    channelId: ThreadChannelId,
    level: ThreadSubscribeLevel
  ) => {
    if (
      !isThreadSubscriptionLoaded(channelId) ||
      savingThreadSubscriptions.value.has(channelId)
    ) {
      return
    }
    savingThreadSubscriptions.value.add(channelId)
    await threadSubscriptionRequests.lock()
    try {
      if (level === getThreadSubscriptionLevel(channelId)) return
      await apis.setMyThreadSubscription(channelId, { level })
      setThreadSubscriptionLevel(channelId, level)
    } finally {
      threadSubscriptionRequests.unlock()
      savingThreadSubscriptions.value.delete(channelId)
    }
  }

  const threadSubscriptionDefaultMap = ref(
    new Map<ChannelId, ThreadSubscriptionDefaultLevel>()
  )
  const threadSubscriptionDefaultLoadState = ref<'loading' | 'ready' | 'error'>(
    'loading'
  )
  const savingThreadSubscriptionDefaults = ref(new Set<ChannelId>())
  const threadSubscriptionDefaultRequests = createMutex()

  const fetchThreadSubscriptionDefaults = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    await threadSubscriptionDefaultRequests.lock()
    try {
      if (threadSubscriptionDefaultLoadState.value === 'ready') {
        if (!ignoreCache) return
      } else {
        threadSubscriptionDefaultLoadState.value = 'loading'
      }
      const res = await apis.getMyThreadSubscriptionDefaults()
      threadSubscriptionDefaultMap.value = new Map(
        res.data.map(s => [s.channelId, s.level])
      )
      threadSubscriptionDefaultLoadState.value = 'ready'
    } catch {
      if (threadSubscriptionDefaultLoadState.value !== 'ready') {
        threadSubscriptionDefaultLoadState.value = 'error'
      }
    } finally {
      threadSubscriptionDefaultRequests.unlock()
    }
  }

  const getThreadSubscriptionDefaultLevel = (channelId: ChannelId) =>
    threadSubscriptionDefaultMap.value.get(channelId) ??
    ThreadSubscriptionDefaultLevel.inherit

  const saveThreadSubscriptionDefaultLevel = async (
    channelId: ChannelId,
    level: ThreadSubscriptionDefaultLevel
  ) => {
    if (
      threadSubscriptionDefaultLoadState.value !== 'ready' ||
      savingThreadSubscriptionDefaults.value.has(channelId) ||
      level === getThreadSubscriptionDefaultLevel(channelId)
    )
      return

    savingThreadSubscriptionDefaults.value.add(channelId)
    await threadSubscriptionDefaultRequests.lock()
    try {
      await apis.setMyThreadSubscriptionDefault(channelId, { level })
      if (level === ThreadSubscriptionDefaultLevel.inherit) {
        threadSubscriptionDefaultMap.value.delete(channelId)
      } else {
        threadSubscriptionDefaultMap.value.set(channelId, level)
      }
    } finally {
      threadSubscriptionDefaultRequests.unlock()
      savingThreadSubscriptionDefaults.value.delete(channelId)
    }
  }

  /**
   * 取得済みの設定から継承を解決する。継承に必要なスレッド・親情報が
   * 未取得の場合は undefined を返すため、呼び出し元で先に取得すること。
   */
  const getEffectiveSubscriptionLevel = (
    channelId: ChannelId
  ): ChannelSubscribeLevel | undefined => {
    const channel = channelsStore.channelsMap.value.get(channelId)
    if (channel) {
      return channel.force
        ? ChannelSubscribeLevel.notified
        : getSubscriptionLevel(channelId)
    }

    const level = getThreadSubscriptionLevel(channelId)
    if (level !== ThreadSubscribeLevel.inherit) return level

    const thread = threadsStore.threadsMap.value.get(channelId)
    if (!thread) return undefined

    const defaultLevel = getThreadSubscriptionDefaultLevel(thread.parentId)
    if (defaultLevel !== ThreadSubscriptionDefaultLevel.inherit) {
      return defaultLevel
    }

    const parent = channelsStore.channelsMap.value.get(thread.parentId)
    if (!parent) return undefined
    return parent.force
      ? ChannelSubscribeLevel.notified
      : getSubscriptionLevel(thread.parentId)
  }

  wsListener.on('MESSAGE_READ', ({ id }) => {
    deleteUnreadChannel(id)
  })

  wsListener.on('reconnect', () => {
    fetchUnreadChannels({ ignoreCache: true })
    fetchSubscriptions({ ignoreCache: true })
    fetchThreadSubscriptions({ ignoreCache: true })
    fetchThreadSubscriptionDefaults({ ignoreCache: true })
  })

  wsListener.on('CHANNEL_SUBSCRIBERS_CHANGED', () => {
    fetchSubscriptions({ ignoreCache: true })
  })

  wsListener.on('THREAD_SUBSCRIBERS_CHANGED', () => {
    fetchThreadSubscriptions({ ignoreCache: true })
  })

  wsListener.on('THREAD_DEFAULT_SUBSCRIBERS_CHANGED', () => {
    fetchThreadSubscriptionDefaults({ ignoreCache: true })
  })

  const checkUnread = async (
    message: Message,
    isCiting: boolean,
    isCurrent: () => boolean
  ) => {
    // 閲覧状態とチャンネル・DM 一覧の初期取得を待つ
    await Promise.all([
      viewStatesStore.viewStatesInitialFetchPromise,
      channelsStore.bothChannelsMapInitialFetchPromise
    ])

    // 閲覧中のチャンネルは未読に追加しない
    if (
      !isCurrent() ||
      viewStatesStore.monitoringChannels.value.has(message.channelId)
    )
      return
    // 自分の投稿は未読に追加しない
    if (meStore.myId.value === message.userId) return

    const noticeable =
      isCiting ||
      detectMentionOfMe(
        message.content,
        meStore.myId.value ?? '',
        meStore.detail.value?.groups ?? []
      ) ||
      !!channelsStore.channelsMap.value.get(message.channelId)?.force
    const isDM = channelsStore.dmChannelsMap.value.has(message.channelId)
    const id = message.channelId
    if (!noticeable && !isDM) {
      if (!channelsStore.channelsMap.value.has(id)) {
        if (!isThreadSubscriptionLoaded(id)) {
          await fetchThreadSubscriptions()
          if (!isThreadSubscriptionLoaded(id)) return
        }
        if (getThreadSubscriptionLevel(id) === ThreadSubscribeLevel.inherit) {
          if (!threadsStore.threadsMap.value.has(id))
            await threadsStore.fetchThread(id)
          if (threadSubscriptionDefaultLoadState.value !== 'ready')
            await fetchThreadSubscriptionDefaults()
          if (threadSubscriptionDefaultLoadState.value !== 'ready') return
        }
      }
      if (pendingSubscriptions && !subscriptionMapFetched.value)
        await pendingSubscriptions
      const level = getEffectiveSubscriptionLevel(id)
      if (level === undefined || level === ChannelSubscribeLevel.none) return
    }
    if (!isCurrent() || viewStatesStore.monitoringChannels.value.has(id)) return

    upsertUnreadChannel(message, noticeable)
  }

  messageMitt.on('addMessage', ({ message, isCiting }) => {
    const id = message.channelId
    const pending = pendingUnread.get(id) ?? { count: 0 }
    pendingUnread.set(id, pending)
    const isCurrent = () => pendingUnread.get(id) === pending
    pending.count++
    void checkUnread(message, isCiting, isCurrent)
      .catch(() => undefined)
      .finally(() => {
        pending.count--
        if (!pending.count && isCurrent()) pendingUnread.delete(id)
      })
  })

  return {
    unreadChannelsMap,
    unreadChannelsMapInitialFetchPromise,
    subscriptionMap,
    threadSubscriptionMap,
    threadSubscriptionLoadState,
    savingThreadSubscriptions,
    threadSubscriptionDefaultMap,
    threadSubscriptionDefaultLoadState,
    savingThreadSubscriptionDefaults,
    fetchThreadSubscription,
    fetchThreadSubscriptions,
    fetchThreadSubscriptionDefaults,
    getThreadSubscriptionLevel,
    isThreadSubscriptionLoaded,
    saveThreadSubscriptionLevel,
    getThreadSubscriptionDefaultLevel,
    saveThreadSubscriptionDefaultLevel,
    getEffectiveSubscriptionLevel,
    subscribedChannels,
    deleteUnreadChannelWithSend,
    fetchUnreadChannels,
    isChannelSubscribed,
    fetchSubscriptions,
    getSubscriptionLevel,
    changeSubscriptionLevel
  }
})

export const useSubscriptionStore = convertToRefsStore(
  useSubscriptionStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useSubscriptionStorePinia, import.meta.hot)
  )
}
