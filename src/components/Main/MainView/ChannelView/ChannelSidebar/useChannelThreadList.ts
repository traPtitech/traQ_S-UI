import type { ThreadChannel } from '@traptitech/traq'

import { type Ref, onScopeDispose, shallowReactive, watch } from 'vue'

import apis from '/@/lib/apis'
import type { ChannelId } from '/@/types/entity-ids'

const pageSize = 100

export interface ChannelThreadListState {
  threads: readonly ThreadChannel[] | undefined
  loading: boolean
  failed: boolean
}

const useChannelThreadList = (channelId: Ref<ChannelId>) => {
  const threadListState = shallowReactive<ChannelThreadListState>({
    threads: undefined,
    loading: false,
    failed: false
  })
  let request: AbortController | undefined

  const cancelRefresh = () => {
    request?.abort()
    request = undefined
    threadListState.loading = false
  }

  const refresh = async () => {
    if (request) return
    const controller = new AbortController()
    const { signal } = controller
    request = controller
    const id = channelId.value
    threadListState.loading = true
    threadListState.failed = false

    try {
      const threads = new Map<ThreadChannel['id'], ThreadChannel>()
      let offset = 0
      while (!signal.aborted) {
        const { data: page } = await apis.getThreads(
          id,
          true,
          pageSize,
          offset,
          '-createdAt',
          { signal }
        )
        if (signal.aborted) return
        for (const thread of page) threads.set(thread.id, thread)
        if (page.length < pageSize) {
          threadListState.threads = [...threads.values()]
          return
        }
        offset += page.length
      }
    } catch {
      if (!signal.aborted) threadListState.failed = true
    } finally {
      if (request === controller) {
        request = undefined
        threadListState.loading = false
      }
    }
  }

  watch(
    channelId,
    () => {
      cancelRefresh()
      threadListState.threads = undefined
      void refresh()
    },
    { immediate: true }
  )
  onScopeDispose(cancelRefresh)

  return { threadListState, refresh, cancelRefresh }
}

export default useChannelThreadList
