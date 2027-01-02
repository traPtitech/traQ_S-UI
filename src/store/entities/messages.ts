import type { Message, MessageStamp } from '@traptitech/traq'

import { ref } from 'vue'

import mitt from 'mitt'
import { defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { timestampMicros } from '/@/lib/basic/date'
import { createEntityCache } from '/@/lib/cache/entityCache'
import { wsListener } from '/@/lib/websocket'
import { useMeStore } from '/@/store/domain/me'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { MessageId, StampId } from '/@/types/entity-ids'

export type MessageArrival = {
  message: Message
  isCiting: boolean
  sequence: number
}

export type MessageReception = { id: MessageId; sequence: number }

type MessageEventMap = {
  messageCreated: MessageReception
  messageUnavailable: MessageReception
  addMessage: MessageArrival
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

const MAX_INACTIVE_MESSAGES = 2000

const useMessagesStorePinia = defineStore('entities/messages', () => {
  const { myId } = useMeStore()

  const messagesMap = ref(new Map<MessageId, Message>())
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

      // 本文が同じなら描画結果のキャッシュキーになっているオブジェクトを維持
      if (current && current.content === message.content) {
        Object.assign(current, message)
      } else {
        cache.set(message.id, message)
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

    // 削除済みの投稿の復活や古い本文への巻き戻りを防ぐため最新の取得を優先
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

  let creationSequence = 0
  const getCreationSequence = () => creationSequence

  wsListener.on('MESSAGE_CREATED', async ({ id, is_citing }) => {
    const sequence = ++creationSequence
    const reception = { id, sequence }
    messageMitt.emit('messageCreated', reception)

    let message: Message
    try {
      message = await fetchMessage({ messageId: id })
    } catch {
      messageMitt.emit('messageUnavailable', reception)

      return
    }

    if (messagesMap.value.has(id)) {
      messageMitt.emit('addMessage', { message, isCiting: is_citing, sequence })
    } else {
      messageMitt.emit('messageUnavailable', reception)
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
  wsListener.on('MESSAGE_PINNED', ({ message_id }) => {
    pinMessage(message_id)
  })
  wsListener.on('MESSAGE_UNPINNED', ({ message_id }) => {
    unpinMessage(message_id)
  })
  wsListener.on('reset', () => {
    pending.clear()
    optimisticStamps.length = 0
    messagesMap.value.clear()
  })

  wsListener.on('reconnect', () => {
    optimisticStamps.length = 0
  })

  return {
    messagesMap,
    getCreationSequence,
    createMessageOwner: cache.createOwner,
    extendMessagesMap,
    fetchMessage,
    addStampLocally,
    removeStampLocally
  }
})

export const useMessagesStore = convertToRefsStore(useMessagesStorePinia)
