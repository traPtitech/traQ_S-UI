import type { Message } from '@traptitech/traq'

import type { Ref } from 'vue'
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onScopeDispose,
  ref,
  watch
} from 'vue'

import useMessageFetcher, {
  type FetchLimit,
  type MessagePage
} from '/@/components/Main/MainView/MessagesScroller/composables/useMessagesFetcher'
import { useChannelMessageSync } from '/@/composables/message/useChannelMessageSync'
import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import useMittListener from '/@/composables/utils/useMittListener'
import { timestampMicros } from '/@/lib/basic/date'
import { fetchChannelPage } from '/@/lib/timeline/sources'
import type { TimelinePage } from '/@/lib/timeline/timeline'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'
import { useUnreadStore } from '/@/store/domain/unread'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

interface PendingLatestLoad {
  receivedMessages: Message[]
  deletedIds: Set<MessageId>
}

/**
 * チャンネルのメッセージ履歴を取得して新着と同期
 *
 * キャッシュの仮表示で既読が進むのを防ぐため同期後に `visibleId` と履歴の末尾を照合
 */
const useChannelMessageFetcher = (
  props: {
    channelId: ChannelId
    entryMessageId?: MessageId
  },
  { fetchLimit, waitHeightResolved }: FetchLimit
) => {
  const { openLatest } = useChannelMessagesCache()
  const visibleId = ref<MessageId>()
  let view = new AbortController()
  const { extendMessagesMap, messagesMap } = useMessagesStore()
  const { available: unreadChannelsAvailable } = useUnreadStore()
  const loadedMessageLatestDate = ref<string>()
  const loadedMessageOldestDate = ref<string>()

  let pendingLatestLoad: PendingLatestLoad | undefined

  const updateDates = (messagesAsc: Message[]) => {
    const oldest = messagesAsc[0]?.createdAt
    const latest = messagesAsc.at(-1)?.createdAt
    if (!oldest || !latest) return

    if (
      !loadedMessageOldestDate.value ||
      timestampMicros(oldest) < timestampMicros(loadedMessageOldestDate.value)
    ) {
      loadedMessageOldestDate.value = oldest
    }

    if (
      !loadedMessageLatestDate.value ||
      timestampMicros(latest) > timestampMicros(loadedMessageLatestDate.value)
    ) {
      loadedMessageLatestDate.value = latest
    }
  }

  const fetchPage = async (
    order: 'asc' | 'desc',
    cursor?: string
  ): Promise<TimelinePage | undefined> => {
    const { signal } = view
    await waitHeightResolved
    if (signal.aborted) return

    try {
      if (order === 'desc' && !cursor) {
        const page = await openLatest(props.channelId, snapshot => {
          if (signal.aborted || !messagesFetcher.needsInitialPage.value) return

          messagesFetcher.restore(snapshot.ids.slice(-fetchLimit.value))
        })
        if (signal.aborted) return

        return {
          ...page,
          messages: page.messages.slice(-fetchLimit.value),
          hasOlder: page.hasOlder || page.messages.length > fetchLimit.value
        }
      }

      const page = await fetchChannelPage(
        props.channelId,
        order,
        cursor,
        signal,
        fetchLimit.value
      )
      if (signal.aborted) return

      extendMessagesMap(page.messages)

      return page
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        return
      }

      throw error
    }
  }

  const fetchFormerMessages = async (isReachedEnd: Ref<boolean>) => {
    const page = await fetchPage('desc', loadedMessageOldestDate.value)
    if (!page) return []

    isReachedEnd.value = !page.hasOlder
    updateDates(page.messages)

    return page.messages.map(message => message.id)
  }

  const preparePage = async (
    page: TimelinePage,
    ids: MessageId[]
  ): Promise<MessagePage | undefined> => {
    const { signal } = view
    await messagesFetcher.renderMessageFromIds(ids)
    if (signal.aborted) return

    // 失敗時に同じ位置から再取得できるよう描画準備の完了後に境界を更新
    updateDates(page.messages)

    return { ids, hasNewer: page.hasNewer }
  }

  const fetchLatterMessages = async () => {
    const page = await fetchPage('asc', loadedMessageLatestDate.value)
    if (!page) return

    return preparePage(
      page,
      page.messages.map(message => message.id)
    )
  }

  const fetchAroundMessages = async (
    entryMessage: Message,
    isReachedEnd: Ref<boolean>
  ) => {
    const date = entryMessage.createdAt
    loadedMessageLatestDate.value = date
    loadedMessageOldestDate.value = date

    const [formerMessageIds, page] = await Promise.all([
      fetchFormerMessages(isReachedEnd),
      fetchPage('asc', date)
    ])
    if (!page) return

    const latterMessageIds = page.messages.map(message => message.id)
    return preparePage(page, [
      ...new Set([...formerMessageIds, entryMessage.id, ...latterMessageIds])
    ])
  }

  const messagesFetcher = useMessageFetcher(
    props,
    computed(() => `ch:${props.channelId}`),
    fetchFormerMessages,
    fetchLatterMessages,
    fetchAroundMessages
  )

  const loadLatestMessages = async () => {
    if (pendingLatestLoad) return false

    const wasReachedLatest = messagesFetcher.isReachedLatest.value
    const load: PendingLatestLoad = {
      receivedMessages: [],
      deletedIds: new Set()
    }
    pendingLatestLoad = load
    if (messagesFetcher.needsInitialPage.value) {
      messagesFetcher.latestState.value = 'initial'
    }

    try {
      let pendingLoad = messagesFetcher.waitForMessageLoad()

      while (pendingLoad) {
        await pendingLoad
        if (pendingLatestLoad !== load) return false

        pendingLoad = messagesFetcher.waitForMessageLoad()
      }

      if (wasReachedLatest && messagesFetcher.isSynchronized.value) return true

      return await messagesFetcher.runMessageLoad(
        async () => {
          if (pendingLatestLoad !== load) return

          const page = await fetchPage('desc')
          if (!page || pendingLatestLoad !== load) return

          const messages = page.messages.filter(
            message => !load.deletedIds.has(message.id)
          )
          const ids = messages.map(message => message.id)

          await messagesFetcher.renderMessageFromIds(ids)
          return { messages, ids, hasMore: page.hasOlder }
        },
        result => {
          if (!result) return

          const { messages, ids, hasMore } = result
          loadedMessageOldestDate.value = undefined
          loadedMessageLatestDate.value = undefined
          updateDates(messages)

          messagesFetcher.lastLoadingDirection.value = 'latest'
          // 描画準備中に削除された投稿の復活を防止
          messagesFetcher.messageIds.value = ids.filter(id =>
            messagesMap.value.has(id)
          )
          messagesFetcher.isReachedEnd.value = !hasMore
          messagesFetcher.latestState.value = 'reached'

          const latestDate = messages.at(-1)?.createdAt
          const loadedIds = new Set(ids)

          for (const message of load.receivedMessages) {
            if (
              loadedIds.has(message.id) ||
              !messagesMap.value.has(message.id)
            ) {
              continue
            }

            if (
              !latestDate ||
              timestampMicros(message.createdAt) >= timestampMicros(latestDate)
            ) {
              messagesFetcher.addNewMessage(message.id, 'message')
            }
          }
        }
      )
    } finally {
      if (pendingLatestLoad === load) {
        pendingLatestLoad = undefined
        if (messagesFetcher.latestState.value === 'initial') {
          messagesFetcher.latestState.value = 'initialFailed'
        }
      }
    }
  }

  onScopeDispose(() => {
    view.abort()
    pendingLatestLoad = undefined
  })

  const init = () => {
    view.abort()
    view = new AbortController()
    pendingLatestLoad = undefined
    messagesFetcher.reset()
    visibleId.value = undefined
    loadedMessageOldestDate.value = undefined
    loadedMessageLatestDate.value = undefined

    if (props.entryMessageId) {
      messagesFetcher.init()

      return
    }

    // eslint-disable-next-line no-console
    void loadLatestMessages().catch(console.error)
  }

  onMounted(init)
  watch([() => props.channelId, () => props.entryMessageId], init)

  const append = async (message: Message) => {
    if (pendingLatestLoad) {
      pendingLatestLoad.receivedMessages.push(message)
      if (!messagesFetcher.isReachedLatest.value) return
    }

    // 末尾ページの反映で新着が消えるのを防ぐため読み込み完了を待つ
    if (!messagesFetcher.isReachedLatest.value) {
      const loading = messagesFetcher.waitForMessageLoad()
      if (!loading) return

      const { signal } = view
      await loading
      if (signal.aborted || !messagesFetcher.isReachedLatest.value) return
    }

    if (
      !messagesMap.value.has(message.id) ||
      messagesFetcher.messageIds.value.includes(message.id)
    ) {
      return
    }

    return messagesFetcher.addNewMessage(message.id, 'message')
  }

  useMittListener(messageMitt, 'deleteMessage', messageId => {
    pendingLatestLoad?.deletedIds.add(messageId)

    const index = messagesFetcher.messageIds.value.indexOf(messageId)
    if (index === -1) return
    messagesFetcher.messageIds.value.splice(index, 1)
  })

  const refresh = async () => {
    try {
      await messagesFetcher.loadNewMessages()

      // 初回取得に失敗した場合は差分だけでは履歴が欠けるため最新ページを再取得
      if (messagesFetcher.needsInitialPage.value) await loadLatestMessages()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('メッセージの再取得に失敗しました', error)
    }
  }

  const syncPending = useChannelMessageSync(
    () => props.channelId,
    append,
    refresh,
    () =>
      messagesFetcher.latestState.value === 'initialFailed' ||
      messagesFetcher.latestState.value === 'refreshFailed'
  )

  const { firstUnreadId } = useTimelineReadState(props.channelId, () => {
    if (
      syncPending.value ||
      !messagesFetcher.isSynchronized.value ||
      !unreadChannelsAvailable.value
    ) {
      return { type: 'unknown' }
    }

    const last = messagesFetcher.messageIds.value.at(-1)
    if (!last) return { type: 'empty' }
    if (last !== visibleId.value) return { type: 'unknown' }

    return { type: 'visible', id: last }
  })

  let deactivated = false

  onDeactivated(() => {
    visibleId.value = undefined
    deactivated = true
  })

  onActivated(() => {
    if (deactivated) void refresh()
    deactivated = false
  })

  return {
    ...messagesFetcher,
    onLoadFormerMessagesRequest: () =>
      messagesFetcher.needsInitialPage.value
        ? loadLatestMessages()
        : messagesFetcher.onLoadFormerMessagesRequest(),
    onLoadLatterMessagesRequest: () =>
      messagesFetcher.needsInitialPage.value
        ? loadLatestMessages()
        : messagesFetcher.onLoadLatterMessagesRequest(),
    visibleId,
    loadLatestMessages,
    firstUnreadId
  }
}

export default useChannelMessageFetcher
