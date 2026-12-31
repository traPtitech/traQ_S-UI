import type { ThreadChannel } from '@traptitech/traq'

import { shallowReactive } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import type {
  ChannelDeletedEvent,
  ThreadCreatedEvent,
  ThreadUpdatedEvent
} from '/@/lib/websocket/events'
import { fetchThreadFromApi } from '/@/store/entities/threads'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId, ThreadChannelId } from '/@/types/entity-ids'

const pageSize = 100

export interface ThreadListState {
  threads: readonly ThreadChannel[] | undefined
  loading: boolean
  failed: boolean
}

const fetchChannelThreads = async (
  parentChannelId: ChannelId,
  signal: AbortSignal
) => {
  const threads = new Map<ThreadChannelId, ThreadChannel>()
  let offset = 0

  while (!signal.aborted) {
    const { data: page } = await apis.getThreads(
      parentChannelId,
      true,
      pageSize,
      offset,
      'createdAt',
      { signal }
    )

    if (signal.aborted) return
    for (const thread of page) threads.set(thread.id, thread)
    if (page.length < pageSize) return [...threads.values()]
    offset += page.length
  }
}

const useThreadListStorePinia = defineStore('domain/threadList', () => {
  const threadListMap = shallowReactive(new Map<ChannelId, ThreadListState>())

  const getThreadList = (parentChannelId: ChannelId): ThreadListState =>
    threadListMap.get(parentChannelId) ?? {
      threads: undefined,
      loading: true,
      failed: false
    }

  const startSync = (parentChannelId: ChannelId) => {
    const controller = new AbortController()
    const { signal } = controller
    const getState = () => threadListMap.get(parentChannelId)
    const setState = (state: ThreadListState) =>
      threadListMap.set(parentChannelId, state)

    const fetchList = async () => {
      const previous = getState()?.threads
      setState({ threads: previous, loading: true, failed: false })

      try {
        const threads = await fetchChannelThreads(parentChannelId, signal)
        if (!signal.aborted) {
          setState({ threads, loading: false, failed: false })
        }
      } catch {
        if (!signal.aborted) {
          setState({ threads: previous, loading: false, failed: true })
        }
      }
    }

    type ThreadChange = 'create' | 'update' | 'delete'
    const applyChange = async (id: ThreadChannelId, change: ThreadChange) => {
      const state = getState()
      if (signal.aborted || !state?.threads) return

      const index = state.threads.findIndex(thread => thread.id === id)
      if (change === 'update' && index === -1) return

      const thread =
        change === 'delete' ? undefined : await fetchThreadFromApi(id)
      if (signal.aborted) return

      if (thread?.parentId !== parentChannelId) {
        if (index !== -1) {
          setState({
            ...state,
            threads: state.threads.filter(item => item.id !== id)
          })
        }

        return
      }

      const item = {
        id,
        parentChannelId,
        parentMessageId: thread.parentMessageId,
        name: thread.name,
        archived: thread.archived,
        creatorId: thread.creatorId
      }
      const threads = [...state.threads]
      if (index === -1) threads.unshift(item)
      else threads[index] = item

      setState({ ...state, threads })
    }

    // 一覧取得中の変更も受信順に反映し、古い応答による上書きを防ぐ。
    let syncQueue = fetchList()

    const enqueue =
      (change: ThreadChange) =>
      (
        event: ThreadCreatedEvent | ThreadUpdatedEvent | ChannelDeletedEvent
      ) => {
        if (
          'parentChannelId' in event &&
          event.parentChannelId !== parentChannelId
        ) {
          return
        }

        syncQueue = syncQueue
          .then(() => applyChange(event.id, change))
          .catch(() => {
            const state = getState()
            if (!signal.aborted && state) setState({ ...state, failed: true })
          })
      }

    const onCreate = enqueue('create')
    const onUpdate = enqueue('update')
    const onDelete = enqueue('delete')

    wsListener.on('THREAD_CREATED', onCreate)
    wsListener.on('THREAD_UPDATED', onUpdate)
    wsListener.on('CHANNEL_DELETED', onDelete)

    return () => {
      controller.abort()
      wsListener.off('THREAD_CREATED', onCreate)
      wsListener.off('THREAD_UPDATED', onUpdate)
      wsListener.off('CHANNEL_DELETED', onDelete)

      const state = getState()
      if (state?.loading) setState({ ...state, loading: false })
    }
  }

  return { threadListMap, getThreadList, startSync }
})

export const useThreadListStore = convertToRefsStore(useThreadListStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useThreadListStorePinia, import.meta.hot)
  )
}
