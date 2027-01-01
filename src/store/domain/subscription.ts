import type { Message, UnreadChannel } from '@traptitech/traq'
import { ChannelSubscribeLevel } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { timestampMicros } from '/@/lib/basic/date'
import { checkBadgeAPISupport } from '/@/lib/dom/browser'
import { detectMentionOfMe } from '/@/lib/markdown/detector'
import { compareMessagePosition } from '/@/lib/messagePosition'
import { removeNotification } from '/@/lib/notification/notification'
import { wsListener } from '/@/lib/websocket'
import type { MessageReadEvent } from '/@/lib/websocket/events'
import { useChannelsStore } from '/@/store/entities/channels'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'
import type { ChannelId, DMChannelId } from '/@/types/entity-ids'

import { useMeStore } from './me'
import { useViewStatesStore } from './viewStates'

const oldestPosition = (unread: UnreadChannel) => ({
  id: unread.oldestMessageId,
  createdAt: unread.since
})

const isBadgingAPISupported = checkBadgeAPISupport()

const updateBadge = async (
  unreadChannelsMap: Map<ChannelId, UnreadChannel>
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
  const meStore = useMeStore()
  const viewStatesStore = useViewStatesStore()
  const { getCreationSequence } = useMessagesStore()

  const unreadChannelsMap = ref(
    new Map<ChannelId | DMChannelId, UnreadChannel>()
  )

  const unreadChannelsMapFetched = ref(false)

  const setUnreadChannelsMap = (
    newUnreadChannelsMap: Map<ChannelId, UnreadChannel>
  ) => {
    unreadChannelsMap.value = newUnreadChannelsMap
    unreadChannelsMapFetched.value = true
    updateBadge(unreadChannelsMap.value)
  }

  const upsertUnreadChannel = (
    message: Readonly<Message>,
    noticeable: boolean
  ) => {
    const current = unreadChannelsMap.value.get(message.channelId)

    if (current) {
      const first = oldestPosition(current)
      const oldest =
        compareMessagePosition(message, first) < 0 ? message : first

      unreadChannelsMap.value.set(message.channelId, {
        ...current,
        count: current.count + 1,
        noticeable: current.noticeable || noticeable,
        since: oldest.createdAt,
        oldestMessageId: oldest.id,
        updatedAt:
          timestampMicros(message.createdAt) >
          timestampMicros(current.updatedAt)
            ? message.createdAt
            : current.updatedAt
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
    unreadChannelsMap.value.delete(channelId)
    updateBadge(unreadChannelsMap.value)
    removeNotification(channelId)
  }

  const pendingReads = new WeakSet<UnreadChannel>()
  const reconciling = new WeakMap<UnreadChannel, string>()

  const applyRead = async ({ id, until }: MessageReadEvent): Promise<void> => {
    const unread = unreadChannelsMap.value.get(id)
    if (!unread) return

    if (
      !until ||
      timestampMicros(unread.updatedAt) < timestampMicros(until.createdAt)
    ) {
      deleteUnreadChannel(id)
      return
    }

    if (compareMessagePosition(oldestPosition(unread), until) > 0) return

    if (unread.count === 1) {
      deleteUnreadChannel(id)
      return
    }

    // 未読の集計だけでは境界より後の件数と最初の ID を特定できない。
    return refreshUnreadChannel(id, until)
  }

  const refreshUnreadChannel = async (
    id: ChannelId,
    until?: MessageReadEvent['until']
  ): Promise<void> => {
    const unread = unreadChannelsMap.value.get(id)
    if (!unread) return

    if (until) {
      if (reconciling.get(unread) === until.id) return
      reconciling.set(unread, until.id)
    } else if (reconciling.has(unread)) return

    try {
      const { data } = await apis.getMyUnreadChannels()
      if (reconciling.get(unread) !== until?.id) return

      // 新着で集計が変わった場合は、現在の未読に既読分が残っているか判定し直す。
      if (unreadChannelsMap.value.get(id) !== unread) {
        if (until) return applyRead({ id, until })
        return
      }

      const remaining = data.find(channel => channel.channelId === id)
      if (!remaining) {
        deleteUnreadChannel(id)
        return
      }

      unreadChannelsMap.value.set(id, remaining)
      updateBadge(unreadChannelsMap.value)
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('未読の再取得に失敗しました', error)
    } finally {
      if (until && reconciling.get(unread) === until.id) {
        reconciling.delete(unread)
      }
    }
  }

  const readThrough = async ({
    channelId,
    id,
    createdAt
  }: Pick<Message, 'channelId' | 'id' | 'createdAt'>) => {
    const unread = unreadChannelsMap.value.get(channelId)
    if (!unread || pendingReads.has(unread)) return

    pendingReads.add(unread)

    try {
      await apis.readChannel(channelId, id)
      await applyRead({ id: channelId, until: { id, createdAt } })
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('チャンネルの既読処理に失敗しました', error)
    } finally {
      pendingReads.delete(unread)
    }
  }

  // サーバーは未読登録の後に MESSAGE_CREATED を送る。本文取得が遅れた分の二重加算を防ぐ。
  let includedThrough = 0
  const fetchUnreadChannels = useSyncedSnapshot({
    fetched: unreadChannelsMapFetched,
    load: async () => {
      const sequence = getCreationSequence()
      const { data } = await apis.getMyUnreadChannels()
      return { sequence, data }
    },
    apply: ({ data, sequence }) => {
      includedThrough = sequence
      setUnreadChannelsMap(
        new Map(data.map(unread => [unread.channelId, unread]))
      )
    },
    clear: () => {
      includedThrough = getCreationSequence()
      unreadChannelsMap.value.clear()
      void updateBadge(unreadChannelsMap.value)
    },
    changes: ['MESSAGE_CREATED', 'MESSAGE_READ']
  })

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

  const fetchSubscriptions = useSyncedSnapshot({
    fetched: subscriptionMapFetched,
    load: async () => (await apis.getMyChannelSubscriptions()).data,
    refreshOn: ['CHANNEL_SUBSCRIBERS_CHANGED'],
    apply: data => {
      subscriptionMap.value = new Map(data.map(s => [s.channelId, s.level]))
    },
    clear: () => {
      subscriptionMap.value.clear()
    }
  })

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

  wsListener.on('MESSAGE_READ', applyRead)

  messageMitt.on('addMessage', async ({ message, isCiting, sequence }) => {
    // 他端末の閲覧状態の取得が完了するのを待つ
    await viewStatesStore.viewStatesInitialFetchPromise
    if (sequence <= includedThrough) return

    // 閲覧中のチャンネルは未読に追加しない
    if (viewStatesStore.monitoringChannels.value.has(message.channelId)) return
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
    if (!noticeable && !isDM && !isChannelSubscribed(message.channelId)) return

    upsertUnreadChannel(message, noticeable)
  })

  return {
    unreadChannelsMapFetched,
    unreadChannelsMap,
    subscriptionMap,
    subscribedChannels,
    readThrough,
    refreshUnreadChannel,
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
