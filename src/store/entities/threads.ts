import type { Channel, PatchThreadRequest } from '@traptitech/traq'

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
  creatorId: string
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
  !!channel.parentId && !!channel.parentMessageId && !!channel.creatorId

const isChannelUnavailable = (error: unknown) =>
  isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)

// 一覧取得と編集後の再取得が古いリクエストを共有しないよう revision もキーに含める
const getChannel = createSingleflight(
  ({ id }: { id: ThreadChannelId; revision?: number }) => apis.getChannel(id)
)

export const fetchThreadFromApi = async (
  id: ThreadChannelId,
  revision?: number
) => {
  try {
    const [{ data }] = await getChannel({ id, revision })
    return isThreadChannel(data) ? data : undefined
  } catch (error) {
    if (isChannelUnavailable(error)) return undefined
    throw error
  }
}

const isEditRejection = (error: unknown) => {
  const status = isAxiosError(error) ? error.response?.status : undefined
  return status !== undefined && status >= 400 && status < 500 && status !== 408
}

type ThreadConfirmation = {
  outcome: 'saved' | 'unknown'
  failed: boolean
}

const useThreadsStorePinia = defineStore('entities/threads', () => {
  const threadsMap = ref(new Map<ThreadChannelId, ThreadChannelDetail>())
  const savingThreadIds = ref(new Set<ThreadChannelId>())
  const threadConfirmations = ref(
    new Map<ThreadChannelId, ThreadConfirmation>()
  )
  const confirmingThreadIds = new Set<ThreadChannelId>()
  const updatesDuringSave = new Set<ThreadChannelId>()
  const revisions = new Map<ThreadChannelId, number>()
  const getRevision = (id: ThreadChannelId) => revisions.get(id) ?? 0
  const invalidateThreadFetch = (id: ThreadChannelId) => {
    revisions.set(id, getRevision(id) + 1)
  }

  const setThread = (thread: ThreadChannelDetail) => {
    threadsMap.value.set(thread.id, thread)
  }
  const deleteThread = (threadId: ThreadChannelId) => {
    invalidateThreadFetch(threadId)
    threadsMap.value.delete(threadId)
    threadConfirmations.value.delete(threadId)
    updatesDuringSave.delete(threadId)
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
    const revision = getRevision(threadId)
    const readCurrentThread = () => {
      const thread = threadsMap.value.get(threadId)
      return thread && accept(thread) ? thread : undefined
    }

    try {
      const channel = await fetchThreadFromApi(threadId, revision)
      if (revision !== getRevision(threadId)) return readCurrentThread()
      if (!channel) {
        deleteThread(threadId)
        return undefined
      }

      if (!accept(channel)) return undefined
      if (!savingThreadIds.value.has(threadId)) {
        setThread(channel)
        threadConfirmations.value.delete(threadId)
      }
      return channel
    } catch (error) {
      if (revision !== getRevision(threadId)) return readCurrentThread()
      throw error
    }
  }

  const confirmThread = async (id: ThreadChannelId) => {
    if (confirmingThreadIds.has(id)) return
    confirmingThreadIds.add(id)
    try {
      let confirmation = threadConfirmations.value.get(id)
      while (confirmation) {
        confirmation.failed = false
        const revision = getRevision(id)
        try {
          await fetchThread(id, { force: true })
        } catch {
          if (revision === getRevision(id)) confirmation.failed = true
        }
        if (revision === getRevision(id)) break
        confirmation = threadConfirmations.value.get(id)
      }
    } finally {
      confirmingThreadIds.delete(id)
    }
  }

  const updateThread = async (threadId: ThreadChannelId) => {
    if (!threadsMap.value.has(threadId)) return
    if (savingThreadIds.value.has(threadId)) {
      updatesDuringSave.add(threadId)
      return
    }
    invalidateThreadFetch(threadId)
    if (threadConfirmations.value.has(threadId)) {
      await confirmThread(threadId)
      return
    }
    await fetchThread(threadId, { force: true })
  }

  const fetchThreads = async () => {
    await Promise.allSettled([...threadsMap.value.keys()].map(updateThread))
  }

  const saveThread = async (
    id: ThreadChannelId,
    patch: PatchThreadRequest
  ): Promise<'saved' | 'skipped' | 'unknown'> => {
    if (
      !threadsMap.value.has(id) ||
      savingThreadIds.value.has(id) ||
      threadConfirmations.value.has(id)
    ) {
      return 'skipped'
    }
    invalidateThreadFetch(id)
    savingThreadIds.value.add(id)
    let outcome: ThreadConfirmation['outcome'] | undefined
    try {
      await apis.editThread(id, patch)
      outcome = 'saved'
      return outcome
    } catch (error) {
      if (isEditRejection(error)) throw error
      outcome = 'unknown'
      return outcome
    } finally {
      invalidateThreadFetch(id)
      savingThreadIds.value.delete(id)
      const needsUpdate = updatesDuringSave.delete(id)
      if (threadsMap.value.has(id)) {
        if (outcome) {
          threadConfirmations.value.set(id, { outcome, failed: false })
          void confirmThread(id)
        } else if (needsUpdate) {
          void updateThread(id).catch(() => undefined)
        }
      }
    }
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
    void updateThread(id).catch(() => undefined)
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
    savingThreadIds,
    threadConfirmations,
    setThread,
    saveThread,
    confirmThread,
    updateThread,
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
