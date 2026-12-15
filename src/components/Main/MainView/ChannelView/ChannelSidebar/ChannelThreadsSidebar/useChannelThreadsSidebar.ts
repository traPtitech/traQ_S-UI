import {
  computed,
  onActivated,
  onDeactivated,
  onScopeDispose,
  ref,
  watch
} from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import { wsListener } from '/@/lib/websocket'
import { useThreadListStore } from '/@/store/domain/threadList'
import type { ChannelId } from '/@/types/entity-ids'

import { provideThreadParentMessages } from './useThreadParentMessage'

export default function useChannelThreadsSidebar(
  getChannelId: () => ChannelId,
  isVisible: () => boolean
) {
  const { getThreadList, startSync } = useThreadListStore()
  const resetParentMessages = provideThreadParentMessages()
  const isActive = ref(true)
  const visibleChannelId = computed(() =>
    isActive.value && isVisible() ? getChannelId() : undefined
  )
  const threadListState = computed(() => getThreadList(getChannelId()))

  onActivated(() => {
    isActive.value = true
  })

  onDeactivated(() => {
    isActive.value = false
  })

  let stopSync: (() => void) | undefined
  const refresh = () => {
    stopSync?.()
    const id = visibleChannelId.value

    resetParentMessages(id !== undefined)
    stopSync = id ? startSync(id) : undefined
  }

  watch(visibleChannelId, refresh, { immediate: true })
  useMittListener(wsListener, 'reconnect', refresh)
  onScopeDispose(() => stopSync?.())

  return { threadListState, refresh }
}
