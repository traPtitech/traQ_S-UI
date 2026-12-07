import type { ThreadChannel } from '@traptitech/traq'

import { onScopeDispose, shallowReactive } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId, ThreadChannelId } from '/@/types/entity-ids'

const pageSize = 100
const refreshDelayMs = 100

export interface ChannelThreadListState {
  threads: readonly ThreadChannel[] | undefined
  loading: boolean
  failed: boolean
}

interface ChannelThreadListSync {
  parentChannelId: ChannelId
  visible: boolean
  needsRefresh: boolean
  requestController?: AbortController
  refreshTimer?: ReturnType<typeof setTimeout>
}

const fetchAllThreads = async (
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
      '-createdAt',
      { signal }
    )
    if (signal.aborted) return
    for (const thread of page) threads.set(thread.id, thread)
    if (page.length < pageSize) return [...threads.values()]
    offset += page.length
  }
}

const useChannelThreadListsStorePinia = defineStore(
  'entities/channelThreadLists',
  () => {
    const listStatesByParentChannelId = shallowReactive(
      new Map<ChannelId, ChannelThreadListState>()
    )
    let currentSync: ChannelThreadListSync | undefined

    const getCurrentSync = (parentChannelId: ChannelId) =>
      currentSync?.parentChannelId === parentChannelId ? currentSync : undefined

    const clearRefreshTimer = (sync: ChannelThreadListSync) => {
      clearTimeout(sync.refreshTimer)
      sync.refreshTimer = undefined
    }

    const cancelRefresh = (sync: ChannelThreadListSync) => {
      clearRefreshTimer(sync)
      sync.needsRefresh = false
      sync.requestController?.abort()
      sync.requestController = undefined

      const state = listStatesByParentChannelId.get(sync.parentChannelId)
      if (state?.loading) {
        listStatesByParentChannelId.set(sync.parentChannelId, {
          ...state,
          loading: false
        })
      }
    }

    const refresh = async (parentChannelId: ChannelId) => {
      const sync = getCurrentSync(parentChannelId)
      if (!sync || sync.requestController) return

      clearRefreshTimer(sync)
      sync.needsRefresh = false
      const controller = new AbortController()
      sync.requestController = controller

      let threads = listStatesByParentChannelId.get(parentChannelId)?.threads
      listStatesByParentChannelId.set(parentChannelId, {
        threads,
        loading: true,
        failed: false
      })

      let failed = false
      try {
        threads = await fetchAllThreads(parentChannelId, controller.signal)
      } catch {
        failed = true
      }

      if (currentSync !== sync || sync.requestController !== controller) return
      sync.requestController = undefined
      listStatesByParentChannelId.set(parentChannelId, {
        threads,
        loading: false,
        failed
      })
      schedulePendingRefresh(sync)
    }

    const schedulePendingRefresh = (sync: ChannelThreadListSync) => {
      if (
        !sync.visible ||
        !sync.needsRefresh ||
        sync.requestController ||
        sync.refreshTimer !== undefined
      )
        return

      sync.refreshTimer = setTimeout(() => {
        void refresh(sync.parentChannelId)
      }, refreshDelayMs)
    }

    const scheduleRefresh = (
      parentChannelId: ChannelId,
      { updatedThreadId }: { updatedThreadId?: ThreadChannelId } = {}
    ) => {
      const sync = getCurrentSync(parentChannelId)
      if (!sync || (!sync.visible && !sync.requestController)) return

      const state = listStatesByParentChannelId.get(parentChannelId)
      if (
        updatedThreadId !== undefined &&
        !sync.requestController &&
        state?.threads !== undefined &&
        !state.failed &&
        !state.threads.some(thread => thread.id === updatedThreadId)
      )
        return

      sync.needsRefresh = true
      schedulePendingRefresh(sync)
    }

    const stopSync = () => {
      if (!currentSync) return
      cancelRefresh(currentSync)
      currentSync = undefined
    }

    const startSync = (parentChannelId: ChannelId, visible: boolean) => {
      stopSync()
      const sync = { parentChannelId, visible, needsRefresh: false }
      currentSync = sync
      void refresh(parentChannelId)

      return () => {
        if (currentSync === sync) stopSync()
      }
    }

    const handleListVisibilityChange = (
      parentChannelId: ChannelId,
      visible: boolean
    ) => {
      const sync = getCurrentSync(parentChannelId)
      if (!sync || sync.visible === visible) return

      sync.visible = visible
      if (visible) void refresh(parentChannelId)
      else clearRefreshTimer(sync)
    }

    const handleReconnect = (parentChannelId: ChannelId) => {
      const sync = getCurrentSync(parentChannelId)
      if (!sync) return

      cancelRefresh(sync)
      if (sync.visible) void refresh(parentChannelId)
    }

    onScopeDispose(stopSync)

    return {
      listStatesByParentChannelId,
      startSync,
      refresh,
      scheduleRefresh,
      handleListVisibilityChange,
      handleReconnect
    }
  }
)

export const useChannelThreadListsStore = convertToRefsStore(
  useChannelThreadListsStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useChannelThreadListsStorePinia, import.meta.hot)
  )
}
