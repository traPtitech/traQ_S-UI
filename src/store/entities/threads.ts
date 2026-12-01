import type { Channel } from '@traptitech/traq'

import { ref } from 'vue'

import { isAxiosError } from 'axios'
import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { isUUID } from '/@/lib/basic/uuid'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId, MessageId, ThreadChannelId } from '/@/types/entity-ids'

export type ThreadChannel = Channel & {
  parentId: string
  parentMessageId: string
}

// SDKにスレッドの型が追加されるまでは応答のフィールドで判定する
export const isThreadChannel = (channel: Channel): channel is ThreadChannel =>
  'parentMessageId' in channel &&
  typeof channel.parentMessageId === 'string' &&
  !!channel.parentMessageId &&
  !!channel.parentId

const getChannel = createSingleflight((id: ThreadChannelId) =>
  apis.getChannel(id)
)

const isChannelUnavailable = (error: unknown) =>
  isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)

const useThreadsStorePinia = defineStore('entities/threads', () => {
  const threadsMap = ref(new Map<ThreadChannelId, ThreadChannel>())

  const setThread = (thread: ThreadChannel) => {
    threadsMap.value.set(thread.id, thread)
  }
  const deleteThread = (threadId: ThreadChannelId) => {
    threadsMap.value.delete(threadId)
  }

  const fetchThread = async (
    threadId: ThreadChannelId,
    { force = false }: { force?: boolean } = {}
  ) => {
    if (!isUUID(threadId)) return undefined
    if (!force && threadsMap.value.has(threadId)) {
      return threadsMap.value.get(threadId)
    }

    try {
      const [{ data: channel }] = await getChannel(threadId)
      if (!isThreadChannel(channel)) {
        deleteThread(threadId)
        return undefined
      }

      setThread(channel)
      return channel
    } catch (error) {
      if (isChannelUnavailable(error)) {
        deleteThread(threadId)
        return undefined
      }
      throw error
    }
  }

  const fetchThreads = async () => {
    const threadIds = [...threadsMap.value.keys()]
    await Promise.allSettled(
      threadIds.map(threadId => fetchThread(threadId, { force: true }))
    )
  }

  const updateThread = async (threadId: ThreadChannelId) => {
    if (!threadsMap.value.has(threadId)) return
    await fetchThread(threadId, { force: true })
  }

  let threadDraft:
    { parentId: ChannelId; parentMessageId: MessageId } | undefined
  const trackThreadDraft = (
    parentId: ChannelId,
    parentMessageId: MessageId
  ) => {
    const draft = { parentId, parentMessageId }
    threadDraft = draft
    return () => {
      if (threadDraft === draft) threadDraft = undefined
    }
  }

  const createThread = async (id: ThreadChannelId) => {
    if (!threadDraft || threadsMap.value.has(id) || !isUUID(id)) return

    try {
      const [{ data: channel }] = await getChannel(id)
      if (
        isThreadChannel(channel) &&
        threadDraft?.parentId === channel.parentId &&
        threadDraft.parentMessageId === channel.parentMessageId
      ) {
        setThread(channel)
      }
    } catch (error) {
      if (isChannelUnavailable(error)) return
      throw error
    }
  }

  wsListener.on('THREAD_CREATED', ({ id }) => {
    createThread(id)
  })
  wsListener.on('THREAD_UPDATED', ({ id }) => {
    updateThread(id)
  })
  wsListener.on('CHANNEL_DELETED', ({ id }) => {
    deleteThread(id)
  })
  wsListener.on('reconnect', () => {
    fetchThreads()
  })

  return { threadsMap, setThread, fetchThread, fetchThreads, trackThreadDraft }
})

export const useThreadsStore = convertToRefsStore(useThreadsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useThreadsStorePinia, import.meta.hot))
}
