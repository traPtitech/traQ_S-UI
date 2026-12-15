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

export type ThreadChannelDetail = Channel & {
  parentId: string
  parentMessageId: string
}

interface SavedThreadDrafts {
  ready: Promise<unknown>
  hasDrafts: () => boolean
  matchesDraft: (thread: ThreadChannelDetail) => boolean
  sync: () => void
}

export const isThreadChannel = (
  channel: Channel
): channel is ThreadChannelDetail =>
  'parentMessageId' in channel &&
  typeof channel.parentMessageId === 'string' &&
  !!channel.parentMessageId &&
  !!channel.parentId

const getChannel = createSingleflight((id: ThreadChannelId) =>
  apis.getChannel(id)
)

const isChannelUnavailable = (error: unknown) =>
  isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)

export const fetchThreadFromApi = async (id: ThreadChannelId) => {
  try {
    const [{ data }] = await getChannel(id)
    return isThreadChannel(data) ? data : undefined
  } catch (error) {
    if (isChannelUnavailable(error)) return undefined
    throw error
  }
}

const useThreadsStorePinia = defineStore('entities/threads', () => {
  const threadsMap = ref(new Map<ThreadChannelId, ThreadChannelDetail>())

  const setThread = (thread: ThreadChannelDetail) => {
    threadsMap.value.set(thread.id, thread)
  }
  const deleteThread = (threadId: ThreadChannelId) => {
    threadsMap.value.delete(threadId)
  }

  const fetchThread = async (
    threadId: ThreadChannelId,
    {
      force = false,
      accept = () => true
    }: {
      force?: boolean
      accept?: (thread: ThreadChannelDetail) => boolean
    } = {}
  ) => {
    if (!isUUID(threadId)) return undefined
    const cached = threadsMap.value.get(threadId)
    if (!force && cached) return accept(cached) ? cached : undefined

    const thread = await fetchThreadFromApi(threadId)
    if (!thread) {
      deleteThread(threadId)
      return undefined
    }

    if (!accept(thread)) return undefined
    setThread(thread)
    return thread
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

  let savedThreadDrafts: SavedThreadDrafts | undefined
  const trackSavedThreadDrafts = (drafts: SavedThreadDrafts) => {
    savedThreadDrafts = drafts
    return () => {
      if (savedThreadDrafts === drafts) savedThreadDrafts = undefined
    }
  }

  const createThread = async (id: ThreadChannelId) => {
    try {
      const saved = savedThreadDrafts
      if (saved) await saved.ready

      const getSavedDrafts = () =>
        saved && savedThreadDrafts === saved ? saved : undefined

      if (!threadDraft && !getSavedDrafts()?.hasDrafts()) return
      await fetchThread(id, {
        accept: thread =>
          (threadDraft?.parentId === thread.parentId &&
            threadDraft.parentMessageId === thread.parentMessageId) ||
          getSavedDrafts()?.matchesDraft(thread) === true
      })
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('作成されたスレッドの取得に失敗しました', error)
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
    savedThreadDrafts?.sync()
  })

  return {
    threadsMap,
    setThread,
    fetchThread,
    fetchThreads,
    trackThreadDraft,
    trackSavedThreadDrafts
  }
})

export const useThreadsStore = convertToRefsStore(useThreadsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useThreadsStorePinia, import.meta.hot))
}
