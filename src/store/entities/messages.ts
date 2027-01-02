import type { Message, MessageStamp } from '@traptitech/traq'

import { ref } from 'vue'

import mitt from 'mitt'
import { defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { timestampMicros } from '/@/lib/basic/date'
import { createEntityCache } from '/@/lib/cache/entityCache'
import { wsListener } from '/@/lib/websocket'
import type { ThreadCreatedEvent } from '/@/lib/websocket/events'
import { useMeStore } from '/@/store/domain/me'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId, MessageId, StampId } from '/@/types/entity-ids'

type MessageEventMap = {
  reconnect: void
  addMessage: { message: Message; isCiting: boolean }
  updateMessage: Message
  deleteMessage: MessageId
  pinMessage: Message
  unpinMessage: MessageId
}

type OptimisticStamp = {
  type: 'add' | 'remove'
  messageId: MessageId
  stampId: StampId
}

export const messageMitt = mitt<MessageEventMap>()

const getLatestMessage = createSingleflight((channelId: ChannelId) =>
  apis.getMessages(
    channelId,
    1,
    undefined,
    undefined,
    undefined,
    undefined,
    'desc'
  )
)

const MAX_INACTIVE_MESSAGES = 2000

const useMessagesStorePinia = defineStore('entities/messages', () => {
  const { myId } = useMeStore()

  const messagesMap = ref(new Map<MessageId, Message>())

  // 初回取得中に届いた作成通知も、親メッセージの取得元によらず反映する。
  const threadLinks = new Map<MessageId, ThreadCreatedEvent>()
  const linkCache = createEntityCache(threadLinks, MAX_INACTIVE_MESSAGES)

  const attachThread = ({
    id,
    parentChannelId,
    parentMessageId
  }: ThreadCreatedEvent) => {
    const parent = messagesMap.value.get(parentMessageId)
    if (!parent) {
      linkCache.set(parentMessageId, { id, parentChannelId, parentMessageId })
    } else if (parent.channelId === parentChannelId) {
      parent.threadId = id
    }
  }

  const cache = createEntityCache(messagesMap.value, MAX_INACTIVE_MESSAGES)
  const pending = new Map<MessageId, Promise<Message>>()

  const extendMessagesMap = (messages: Message[]) => {
    for (const message of messages) {
      const current = messagesMap.value.get(message.id)
      if (
        current &&
        timestampMicros(current.updatedAt) > timestampMicros(message.updatedAt)
      ) {
        continue
      }

      const thread = threadLinks.get(message.id)
      if (thread) {
        if (thread.parentChannelId === message.channelId) {
          message.threadId = thread.id
        }

        linkCache.invalidate(message.id)
      }

      if (!message.threadId && current?.threadId) {
        message.threadId = current.threadId
      }

      // 本文が同じなら描画結果のキャッシュキーになっているオブジェクトを維持
      if (current && current.content === message.content) {
        Object.assign(current, message)
      } else {
        cache.set(message.id, message)
      }
    }
  }

  const syncMessageThreads = async (ids: readonly MessageId[]) => {
    const pending = ids.filter(id => {
      const message = messagesMap.value.get(id)
      return message && !message.threadId
    })

    const batchSize = 200

    for (let offset = 0; offset < pending.length; offset += batchSize) {
      const messageIds = pending.slice(offset, offset + batchSize)
      const { data } = await apis.queryMessages({ messageIds })

      for (const { id, channelId, threadId } of data) {
        if (threadId) {
          attachThread({
            id: threadId,
            parentChannelId: channelId,
            parentMessageId: id
          })
        }
      }
    }
  }

  const deleteMessage = (messageId: MessageId) => {
    pending.delete(messageId)
    cache.invalidate(messageId)

    messageMitt.emit('deleteMessage', messageId)
  }

  const fetchMessage = async ({
    messageId,
    ignoreCache = false
  }: {
    messageId: MessageId
    ignoreCache?: boolean
  }) => {
    if (!ignoreCache) {
      const cached = messagesMap.value.get(messageId) ?? pending.get(messageId)
      if (cached) return cached
    }

    // 削除・再取得で無効になったリクエストの応答はストアに反映しない。
    const request: Promise<Message> = apis
      .getMessage(messageId)
      .then(({ data }) => {
        const latest = pending.get(messageId)
        if (latest !== request) {
          return latest ?? messagesMap.value.get(messageId) ?? data
        }

        extendMessagesMap([data])

        return messagesMap.value.get(messageId) ?? data
      })

    pending.set(messageId, request)

    try {
      return await request
    } finally {
      if (pending.get(messageId) === request) pending.delete(messageId)
    }
  }

  const fetchLatestMessage = async (channelId: ChannelId) => {
    const [{ data: messages }, shared] = await getLatestMessage(channelId)
    if (!shared) {
      extendMessagesMap(messages)
    }
    return messages[0]
  }

  const updateMessageStamps = (
    messageId: MessageId,
    stamps: MessageStamp[]
  ) => {
    const message = messagesMap.value.get(messageId)
    if (!message) return
    message.stamps = stamps
  }
  const pinMessage = (messageId: MessageId) => {
    const message = messagesMap.value.get(messageId)
    if (!message) return
    message.pinned = true

    messageMitt.emit('pinMessage', message)
  }

  const unpinMessage = (messageId: MessageId) => {
    const message = messagesMap.value.get(messageId)
    if (message) {
      message.pinned = false
    }

    messageMitt.emit('unpinMessage', messageId)
  }

  const optimisticStamps: OptimisticStamp[] = []

  const addOptimisticStamp = (stamp: OptimisticStamp) => {
    optimisticStamps.push(stamp)
  }

  const removeOptimisticStamp = (stamp: OptimisticStamp): boolean => {
    const index = optimisticStamps.findIndex(
      s =>
        s.type === stamp.type &&
        s.messageId === stamp.messageId &&
        s.stampId === stamp.stampId
    )
    if (index !== -1) {
      optimisticStamps.splice(index, 1)
      return true
    }
    return false
  }

  const addStampLocally = (messageId: MessageId, stampId: StampId) => {
    if (myId.value === undefined) return

    if (!messagesMap.value.has(messageId)) return

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const { stamps } = messagesMap.value.get(messageId)!

    const currentCount =
      stamps.find(
        stamp => stamp.stampId === stampId && stamp.userId === myId.value
      )?.count ?? 0

    const newStamps =
      currentCount > 0
        ? // スタンプが既に押されている場合はカウントを増やす
          stamps.map(stamp =>
            stamp.stampId === stampId && stamp.userId === myId.value
              ? {
                  ...stamp,
                  count: currentCount + 1,
                  updatedAt: new Date().toISOString()
                }
              : stamp
          )
        : // スタンプが押されていない場合は新しく追加
          [
            ...stamps,
            {
              userId: myId.value,
              stampId,
              count: 1,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }
          ]
    updateMessageStamps(messageId, newStamps)

    addOptimisticStamp({ type: 'add', messageId, stampId })

    return () => {
      removeOptimisticStamp({ type: 'add', messageId, stampId })

      if (!messagesMap.value.has(messageId)) return

      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const { stamps } = messagesMap.value.get(messageId)!

      const revertedStamps = stamps
        .map(stamp =>
          stamp.stampId === stampId && stamp.userId === myId.value
            ? stamp.count > 1
              ? { ...stamp, count: stamp.count - 1 }
              : undefined
            : stamp
        )
        .filter(stamp => !!stamp)
      updateMessageStamps(messageId, revertedStamps)
    }
  }

  const removeStampLocally = (messageId: MessageId, stampId: StampId) => {
    if (myId.value === undefined) return

    if (!messagesMap.value.has(messageId)) return

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const { stamps } = messagesMap.value.get(messageId)!

    const index = stamps.findIndex(
      stamp => stamp.stampId === stampId && stamp.userId === myId.value
    )
    const removingStamp = stamps[index]
    const newStamps = stamps.filter((_, i) => i !== index)

    updateMessageStamps(messageId, newStamps)

    addOptimisticStamp({ type: 'remove', messageId, stampId })

    return () => {
      removeOptimisticStamp({ type: 'remove', messageId, stampId })

      if (!messagesMap.value.has(messageId)) return

      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const { stamps } = messagesMap.value.get(messageId)!

      if (removingStamp === undefined) return
      const revertedStamps = [...stamps, removingStamp]
      updateMessageStamps(messageId, revertedStamps)
    }
  }

  wsListener.on('MESSAGE_CREATED', async ({ id, is_citing }) => {
    const message = await fetchMessage({ messageId: id })
    if (messagesMap.value.has(id)) {
      messageMitt.emit('addMessage', { message, isCiting: is_citing })
    }
  })
  wsListener.on('MESSAGE_UPDATED', async ({ id }) => {
    const message = await fetchMessage({ messageId: id, ignoreCache: true })
    if (messagesMap.value.has(id)) messageMitt.emit('updateMessage', message)
  })
  wsListener.on('MESSAGE_DELETED', ({ id }) => {
    deleteMessage(id)
  })
  wsListener.on('MESSAGE_STAMPED', e => {
    const removed = removeOptimisticStamp({
      type: 'add',
      messageId: e.message_id,
      stampId: e.stamp_id
    })
    if (removed) return

    const {
      message_id: messageId,
      user_id: userId,
      stamp_id: stampId,
      count,
      created_at: createdAt
    } = e
    if (!messagesMap.value.has(messageId)) return

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const { stamps } = messagesMap.value.get(messageId)!

    // 既に押されているスタンプは更新、新規は追加
    if (
      stamps.some(stamp => stamp.stampId === stampId && stamp.userId === userId)
    ) {
      const newStamps = stamps.map(stamp =>
        stamp.stampId === stampId && stamp.userId === userId
          ? { ...stamp, count, createdAt: createdAt }
          : stamp
      )
      updateMessageStamps(messageId, newStamps)
    } else {
      const stamp: MessageStamp = {
        userId,
        stampId,
        count,
        createdAt,
        updatedAt: createdAt
      }
      updateMessageStamps(messageId, [...stamps, stamp])
    }
  })
  wsListener.on('MESSAGE_UNSTAMPED', e => {
    const removed = removeOptimisticStamp({
      type: 'remove',
      messageId: e.message_id,
      stampId: e.stamp_id
    })
    if (removed) return

    const { message_id: messageId, user_id: userId, stamp_id: stampId } = e
    if (!messagesMap.value.has(messageId)) return

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const { stamps } = messagesMap.value.get(messageId)!

    const newStamps = stamps.filter(
      stamp => !(stamp.stampId === stampId && stamp.userId === userId)
    )

    updateMessageStamps(messageId, newStamps)
  })
  wsListener.on('THREAD_CREATED', attachThread)
  wsListener.on('THREAD_UPDATED', attachThread)
  wsListener.on('MESSAGE_PINNED', ({ message_id }) => {
    pinMessage(message_id)
  })
  wsListener.on('MESSAGE_UNPINNED', ({ message_id }) => {
    unpinMessage(message_id)
  })
  // reconnect時のメッセージの再取得処理はそれぞれの方で行う
  wsListener.on('reconnect', () => {
    optimisticStamps.length = 0
    messageMitt.emit('reconnect')
  })

  return {
    messagesMap,
    createMessageOwner: cache.createOwner,
    extendMessagesMap,
    attachThread,
    syncMessageThreads,
    fetchMessage,
    fetchLatestMessage,
    addStampLocally,
    removeStampLocally
  }
})

export const useMessagesStore = convertToRefsStore(useMessagesStorePinia)
