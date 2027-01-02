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
  type FetchLimit
} from '/@/components/Main/MainView/MessagesScroller/composables/useMessagesFetcher'
import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import useMittListener from '/@/composables/utils/useMittListener'
import apis from '/@/lib/apis'
import { timestampMicros } from '/@/lib/basic/date'
import { wsListener } from '/@/lib/websocket'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

interface PendingLatestLoad {
  receivedMessages: Message[]
  deletedIds: Set<MessageId>
}

interface GetMessagesParams {
  channelId: string
  limit?: number
  offset?: number
  since?: string
  until?: string
  inclusive?: boolean
  order?: 'asc' | 'desc'
}

const useChannelMessageFetcher = (
  props: {
    channelId: ChannelId
    entryMessageId?: MessageId
  },
  { fetchLimit, waitHeightResolved }: FetchLimit
) => {
  const { extendMessagesMap, messagesMap } = useMessagesStore()
  const { unreadChannelsMapFetched } = useSubscriptionStore()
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

  const fetchMessagesByChannelId = async (
    params: GetMessagesParams,
    deletedIds?: ReadonlySet<MessageId>
  ) => {
    const res = await apis.getMessages(
      params.channelId,
      params.limit,
      params.offset,
      params.since,
      params.until,
      params.inclusive,
      params.order
    )

    const messages = deletedIds
      ? res.data.filter(message => !deletedIds.has(message.id))
      : res.data
    extendMessagesMap(messages)

    return {
      messages,
      hasMore: res.headers['x-traq-more'] === 'true'
    }
  }

  const fetchFormerMessages = async (isReachedEnd: Ref<boolean>) => {
    await waitHeightResolved
    const { messages: messagesDesc, hasMore } = await fetchMessagesByChannelId({
      channelId: props.channelId,
      limit: fetchLimit.value,
      order: 'desc',
      until: loadedMessageOldestDate.value
    })

    if (!hasMore) {
      isReachedEnd.value = true
    }

    const messagesAsc = messagesDesc.toReversed()
    updateDates(messagesAsc)

    return messagesAsc.map(message => message.id)
  }

  const fetchLatterMessages = async (
    isReachedLatest: Ref<boolean>
  ): Promise<MessageId[]> => {
    await waitHeightResolved
    const { messages: messagesAsc, hasMore } = await fetchMessagesByChannelId({
      channelId: props.channelId,
      limit: fetchLimit.value,
      order: 'asc',
      since: loadedMessageLatestDate.value
    })

    isReachedLatest.value = !hasMore

    updateDates(messagesAsc)

    return messagesAsc.map(message => message.id)
  }

  const fetchAroundMessages = async (
    entryMessage: Message,
    isReachedLatest: Ref<boolean>,
    isReachedEnd: Ref<boolean>
  ) => {
    const date = entryMessage.createdAt
    loadedMessageLatestDate.value = date
    loadedMessageOldestDate.value = date

    await waitHeightResolved
    const [formerMessageIds, latterMessageIds] = await Promise.all([
      fetchFormerMessages(isReachedEnd),
      fetchLatterMessages(isReachedLatest)
    ])
    return [
      ...new Set([...formerMessageIds, entryMessage.id, ...latterMessageIds])
    ]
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

    const channelId = props.channelId
    const wasReachedLatest = messagesFetcher.isReachedLatest.value
    const load: PendingLatestLoad = {
      receivedMessages: [],
      deletedIds: new Set()
    }
    pendingLatestLoad = load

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
          await waitHeightResolved

          const { messages: messagesDesc, hasMore } =
            await fetchMessagesByChannelId(
              { channelId, limit: fetchLimit.value, order: 'desc' },
              load.deletedIds
            )

          const messages = messagesDesc.toReversed()
          const ids = messages.map(message => message.id)

          await messagesFetcher.renderMessageFromIds(ids)
          return { messages, ids, hasMore }
        },
        ({ messages, ids, hasMore }) => {
          loadedMessageOldestDate.value = undefined
          loadedMessageLatestDate.value = undefined
          updateDates(messages)

          messagesFetcher.lastLoadingDirection.value = 'latest'
          // 描画準備中に削除された投稿を一覧に戻さない。
          messagesFetcher.messageIds.value = ids.filter(id =>
            messagesMap.value.has(id)
          )
          messagesFetcher.isReachedEnd.value = !hasMore
          messagesFetcher.isReachedLatest.value = true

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
      }
    }
  }

  onScopeDispose(() => {
    pendingLatestLoad = undefined
  })

  const reset = () => {
    pendingLatestLoad = undefined
    messagesFetcher.reset()
    loadedMessageOldestDate.value = undefined
    loadedMessageLatestDate.value = undefined
  }

  const init = () => {
    messagesFetcher.init()
  }

  onMounted(() => {
    reset()
    init()
  })
  watch(
    () => props.entryMessageId,
    (newVal, oldVal) => {
      if (newVal === oldVal) {
        return
      }
      reset()
      init()
    }
  )
  watch(
    () => props.channelId,
    (newVal, oldVal) => {
      if (newVal === oldVal) {
        return
      }
      reset()
      init()
    }
  )

  useMittListener(messageMitt, 'addMessage', ({ message }) => {
    if (props.channelId !== message.channelId) return
    pendingLatestLoad?.receivedMessages.push(message)
    if (!messagesFetcher.isReachedLatest.value) return

    messagesFetcher.addNewMessage(message.id, 'message')
  })
  useMittListener(messageMitt, 'deleteMessage', messageId => {
    pendingLatestLoad?.deletedIds.add(messageId)

    const index = messagesFetcher.messageIds.value.indexOf(messageId)
    if (index === -1) return
    messagesFetcher.messageIds.value.splice(index, 1)
  })
  useMittListener(wsListener, 'reconnect', () => {
    messagesFetcher.loadNewMessages()
  })

  const { firstUnreadId } = useTimelineReadState(props.channelId, () => {
    if (
      !messagesFetcher.isSynchronized.value ||
      !unreadChannelsMapFetched.value
    ) {
      return { type: 'unknown' }
    }

    const last = messagesFetcher.messageIds.value.at(-1)
    if (last) return { type: 'visible', id: last }
    if (messagesFetcher.isLoading.value) return { type: 'unknown' }

    return { type: 'empty' }
  })

  let deactivated = false

  onDeactivated(() => {
    deactivated = true
  })

  onActivated(() => {
    if (deactivated) void messagesFetcher.loadNewMessages()
    deactivated = false
  })

  return {
    ...messagesFetcher,
    loadLatestMessages,
    firstUnreadId
  }
}

export default useChannelMessageFetcher
