import type { Message } from '@traptitech/traq'

import type { Ref, ShallowRef } from 'vue'
import {
  computed,
  onActivated,
  onMounted,
  onScopeDispose,
  ref,
  watch
} from 'vue'

import useFetchLimit from '/@/components/Main/MainView/MessagesScroller/composables/useFetchLimit'
import useMessageFetcher from '/@/components/Main/MainView/MessagesScroller/composables/useMessagesFetcher'
import type { MessageScrollerInstance } from '/@/components/Main/MainView/MessagesScroller/legacy/LegacyMessagesScroller.vue'
import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import useMittListener from '/@/composables/utils/useMittListener'
import apis from '/@/lib/apis'
import { compareDateString } from '/@/lib/basic/date'
import { wsListener } from '/@/lib/websocket'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

/** 一つのメッセージの最低の高さ (CSSに依存) */
const MESSAGE_HEIGHT = 60

interface GetMessagesParams {
  channelId: string
  limit?: number
  offset?: number
  since?: Date
  until?: Date
  inclusive?: boolean
  order?: 'asc' | 'desc'
}

const useChannelMessageFetcher = (
  scrollerRef: ShallowRef<MessageScrollerInstance | undefined>,
  props: {
    channelId: ChannelId
    entryMessageId?: MessageId
  }
) => {
  const { extendMessagesMap } = useMessagesStore()
  const { unreadChannelsMapFetched } = useSubscriptionStore()
  const { fetchLimit, waitHeightResolved } = useFetchLimit(
    scrollerRef,
    MESSAGE_HEIGHT
  )
  const loadedMessageLatestDate = ref<Date>()
  const loadedMessageOldestDate = ref<Date>()

  // 最新ページの取得結果と合流できるよう、最新ページの取得・反映を待つ間に届いた新着投稿を保持
  let pendingLiveMessages: Message[] | undefined

  const updateDates = (messagesAsc: Message[]) => {
    if (messagesAsc.length <= 0) return

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const firstMessage = messagesAsc[0]!
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const lastMessage = messagesAsc.at(-1)!

    const firstMessageDate = new Date(firstMessage.createdAt)
    const lastMessageDate = new Date(lastMessage.createdAt)

    const oldDate =
      firstMessageDate < lastMessageDate ? firstMessageDate : lastMessageDate
    const newDate =
      firstMessageDate < lastMessageDate ? lastMessageDate : firstMessageDate

    if (
      !loadedMessageOldestDate.value ||
      oldDate < loadedMessageOldestDate.value
    ) {
      loadedMessageOldestDate.value = oldDate
    }
    if (
      !loadedMessageLatestDate.value ||
      loadedMessageLatestDate.value < newDate
    ) {
      loadedMessageLatestDate.value = newDate
    }
  }

  const fetchMessagesByChannelId = async (params: GetMessagesParams) => {
    const res = await apis.getMessages(
      params.channelId,
      params.limit,
      params.offset,
      params.since?.toISOString(),
      params.until?.toISOString(),
      params.inclusive,
      params.order
    )
    extendMessagesMap(res.data)
    return {
      messages: res.data,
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
  ): Promise<ChannelId[]> => {
    await waitHeightResolved
    const { messages: messagesAsc, hasMore } = await fetchMessagesByChannelId({
      channelId: props.channelId,
      limit: fetchLimit.value,
      order: 'asc',
      since: loadedMessageLatestDate.value
    })

    if (!hasMore) {
      isReachedLatest.value = true
    }

    updateDates(messagesAsc)

    return messagesAsc.map(message => message.id)
  }

  const fetchAroundMessages = async (
    entryMessage: Message,
    isReachedLatest: Ref<boolean>,
    isReachedEnd: Ref<boolean>
  ) => {
    const date = new Date(entryMessage.createdAt)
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

  // 直近のメッセージを取得し作成日時昇順で並べ替えて返す
  const fetchNewMessages = async (isReachedLatest: Ref<boolean>) => {
    await waitHeightResolved
    const { messages: messagesDesc, hasMore } = await fetchMessagesByChannelId({
      channelId: props.channelId,
      limit: fetchLimit.value,
      order: 'desc',
      since: loadedMessageLatestDate.value
    })

    if (!hasMore) {
      isReachedLatest.value = true
    }

    const messagesAsc = messagesDesc.toReversed()
    updateDates(messagesAsc)

    return messagesAsc.map(message => message.id)
  }

  const messagesFetcher = useMessageFetcher(
    props,
    computed(() => `ch:${props.channelId}`),
    fetchFormerMessages,
    fetchLatterMessages,
    fetchAroundMessages,
    fetchNewMessages
  )

  const loadLatestMessages = async () => {
    if (pendingLiveMessages) return false

    const channelId = props.channelId
    const wasReachedLatest = messagesFetcher.isReachedLatest.value
    const receivedMessages: Message[] = []
    pendingLiveMessages = receivedMessages

    try {
      let pendingLoad = messagesFetcher.waitForMessageLoad()

      while (pendingLoad) {
        await pendingLoad
        if (pendingLiveMessages !== receivedMessages) return false

        pendingLoad = messagesFetcher.waitForMessageLoad()
      }

      if (wasReachedLatest && messagesFetcher.isReachedLatest.value) return true

      return await messagesFetcher.runMessageLoad(
        async () => {
          await waitHeightResolved

          const { messages: messagesDesc, hasMore } =
            await fetchMessagesByChannelId({
              channelId,
              limit: fetchLimit.value,
              order: 'desc'
            })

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
          messagesFetcher.messageIds.value = ids
          messagesFetcher.isReachedEnd.value = !hasMore
          messagesFetcher.isReachedLatest.value = true

          const latestDate = messages.at(-1)?.createdAt
          const loadedIds = new Set(ids)

          for (const message of receivedMessages) {
            if (loadedIds.has(message.id)) continue

            if (
              !latestDate ||
              compareDateString(message.createdAt, latestDate) >= 0
            ) {
              messagesFetcher.addNewMessage(message.id, 'message')
            }
          }
        }
      )
    } finally {
      if (pendingLiveMessages === receivedMessages) {
        pendingLiveMessages = undefined
      }
    }
  }

  onScopeDispose(() => {
    pendingLiveMessages = undefined
  })

  const reset = () => {
    pendingLiveMessages = undefined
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
    pendingLiveMessages?.push(message)
    if (!messagesFetcher.isReachedLatest.value) return

    messagesFetcher.addNewMessage(message.id, 'message')
  })
  useMittListener(messageMitt, 'deleteMessage', messageId => {
    const index = messagesFetcher.messageIds.value.indexOf(messageId)
    if (index === -1) return
    messagesFetcher.messageIds.value.splice(index, 1)
  })
  useMittListener(wsListener, 'reconnect', () => {
    messagesFetcher.loadNewMessages()
  })

  const { firstUnreadId } = useTimelineReadState(props.channelId, () => {
    if (
      !messagesFetcher.isReachedLatest.value ||
      !unreadChannelsMapFetched.value
    ) {
      return { type: 'unknown' }
    }

    const last = messagesFetcher.messageIds.value.at(-1)
    if (last) return { type: 'visible', id: last }
    if (messagesFetcher.isLoading.value) return { type: 'unknown' }

    return { type: 'empty' }
  })

  onActivated(() => {
    messagesFetcher.loadNewMessages()
  })

  return {
    ...messagesFetcher,
    loadLatestMessages,
    firstUnreadId
  }
}

export default useChannelMessageFetcher
