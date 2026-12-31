import type { FileInfo, Message, MessageStamp, Ogp } from '@traptitech/traq'

import { ref } from 'vue'

import type { AxiosError } from 'axios'
import mitt from 'mitt'
import { defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { wsListener } from '/@/lib/websocket'
import type { ThreadCreatedEvent } from '/@/lib/websocket/events'
import { useMeStore } from '/@/store/domain/me'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type {
  ChannelId,
  ExternalUrl,
  FileId,
  MessageId,
  StampId
} from '/@/types/entity-ids'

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

const getMessage = createSingleflight(apis.getMessage.bind(apis))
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
const getFileMeta = createSingleflight(apis.getFileMeta.bind(apis))
const getOgp = createSingleflight(apis.getOgp.bind(apis))

const useMessagesStorePinia = defineStore('entities/messages', () => {
  const { myId } = useMeStore()

  /**
   * ここでは内容が更新されることのみを保障する
   * それぞれの方でメッセージIDの追加、削除の更新はする必要がある
   */
  const messagesMap = ref(new Map<MessageId, Message>())

  const attachThread = ({
    id,
    parentChannelId,
    parentMessageId
  }: ThreadCreatedEvent) => {
    const parent = messagesMap.value.get(parentMessageId)
    if (parent && parent.channelId === parentChannelId) parent.threadId = id
  }

  const cacheMessage = (message: Message) => {
    // 取得中に届いたスレッド作成通知を古いレスポンスで上書きしない。
    const cached = messagesMap.value.get(message.id)
    if (!message.threadId && cached?.threadId) {
      message.threadId = cached.threadId
    }

    messagesMap.value.set(message.id, message)
  }

  const extendMessagesMap = (messages: Message[]) => {
    for (const message of messages) cacheMessage(message)
  }

  // 初回取得中は親メッセージがキャッシュにないため、取得完了後に作成通知を反映する。
  const withThreadCreations = async <T>(load: () => Promise<T>) => {
    const created: ThreadCreatedEvent[] = []
    const remember = (thread: ThreadCreatedEvent) => created.push(thread)
    wsListener.on('THREAD_CREATED', remember)

    try {
      const result = await load()
      for (const thread of created) attachThread(thread)
      return result
    } finally {
      wsListener.off('THREAD_CREATED', remember)
    }
  }

  const fetchChannelMessages = (...args: Parameters<typeof apis.getMessages>) =>
    withThreadCreations(async () => {
      const response = await apis.getMessages(...args)
      extendMessagesMap(response.data)
      return response
    })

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
    messagesMap.value.delete(messageId)

    messageMitt.emit('deleteMessage', messageId)
  }

  const fetchMessage = async ({
    messageId,
    ignoreCache = false
  }: {
    messageId: MessageId
    ignoreCache?: boolean
  }) => {
    if (!ignoreCache && messagesMap.value.has(messageId)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return messagesMap.value.get(messageId)!
    }

    return withThreadCreations(async () => {
      const [{ data: message }, shared] = await getMessage(messageId)
      if (!shared) cacheMessage(message)
      return message
    })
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

  /*
    TODO: メッセージ一覧を取得するPromiseをここに置く
    さらにabortControllerをここにおけば、Promise変わったときにabortすることで
    同時に取得するのを止められる
  */
  const fileMetaDataMap = ref(new Map<FileId, FileInfo>())
  const fetchFileMetaData = async ({
    fileId,
    ignoreCache = false
  }: {
    fileId: FileId
    ignoreCache?: boolean
  }) => {
    if (!ignoreCache && fileMetaDataMap.value.has(fileId)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return fileMetaDataMap.value.get(fileId)!
    }

    const [{ data: fileMetaData }, shared] = await getFileMeta(fileId)
    if (!shared) {
      fileMetaDataMap.value.set(fileMetaData.id, fileMetaData)
    }
    return fileMetaData
  }

  const ogpDataMap = ref(new Map<ExternalUrl, Ogp | undefined>())
  const fetchOgpData = async ({
    url,
    ignoreCache = false
  }: {
    url: ExternalUrl
    ignoreCache?: boolean
  }) => {
    if (!ignoreCache && ogpDataMap.value.has(url)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return ogpDataMap.value.get(url)!
    }

    try {
      const [{ data: ogpData }, shared] = await getOgp(url)
      // ページにOGPが存在しない場合、undefinedを返す
      if (ogpData.type === 'empty') {
        if (!shared) ogpDataMap.value.set(url, undefined)
        return undefined
      }
      if (!shared) {
        ogpDataMap.value.set(url, ogpData)
      }
      return ogpData
    } catch (e: unknown) {
      const err = e as AxiosError
      // eslint-disable-next-line no-console
      console.error(err)

      return undefined
    }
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
    messageMitt.emit('addMessage', { message, isCiting: is_citing })
  })
  wsListener.on('MESSAGE_UPDATED', async ({ id }) => {
    const message = await fetchMessage({
      messageId: id,
      ignoreCache: true
    })
    messageMitt.emit('updateMessage', message)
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
    messageMitt.emit('reconnect')
  })

  return {
    messagesMap,
    fileMetaDataMap,
    ogpDataMap,
    extendMessagesMap,
    attachThread,
    syncMessageThreads,
    fetchChannelMessages,
    fetchMessage,
    fetchLatestMessage,
    fetchFileMetaData,
    fetchOgpData,
    addStampLocally,
    removeStampLocally
  }
})

export const useMessagesStore = convertToRefsStore(useMessagesStorePinia)
