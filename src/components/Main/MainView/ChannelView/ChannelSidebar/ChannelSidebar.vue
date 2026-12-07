<template>
  <PrimaryViewSidebar :is-sidebar-opener-ready="isSidebarOpenerReady">
    <template #page>
      <div :class="$style.panel">
        <ChannelSidebarControls
          v-model="sidebarMode"
          :viewer-ids="activeViewingUsers"
          :inactive-viewer-ids="inactiveViewingUsers"
          @close="closeSidebar"
          @open-viewers="openInformationViewers"
        />
        <ChannelInformationSidebar
          v-if="sidebarMode === 'information'"
          v-model:is-viewers-detail-open="isViewersDetailOpen"
          :channel-id="channelId"
          :pinned-messages="pinnedMessages"
          :active-viewing-users="activeViewingUsers"
          :inactive-viewing-users="inactiveViewingUsers"
        />
        <ChannelThreadsSidebar
          v-else
          :channel-id="channelId"
          :thread-list-state="threadListState"
          :preview-revision="previewRevision"
          @retry="refresh(channelId)"
          @request-parent-message="fetchParentMessage"
        />
      </div>
    </template>
    <template #opener>
      <ChannelSidebarHidden
        :viewer-ids="activeViewingUsers"
        :inactive-viewer-ids="inactiveViewingUsers"
        @open="openSidebar"
        @open-viewers="openInformationViewers"
      />
    </template>
  </PrimaryViewSidebar>
</template>

<script lang="ts" setup>
import type { Pin } from '@traptitech/traq'

import { computed, onActivated, onDeactivated, ref, toRef, watch } from 'vue'

import PrimaryViewSidebar from '/@/components/Main/MainView/PrimaryViewSidebar/PrimaryViewSidebar.vue'
import useSidebar from '/@/composables/mainView/useSidebar'
import useMittListener from '/@/composables/utils/useMittListener'
import { wsListener } from '/@/lib/websocket'
import { useChannelThreadListsStore } from '/@/store/entities/channelThreadLists'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId, UserId } from '/@/types/entity-ids'

import ChannelInformationSidebar from './ChannelInformationSidebar/ChannelInformationSidebar.vue'
import ChannelSidebarControls from './ChannelSidebarControls.vue'
import ChannelSidebarHidden from './ChannelSidebarHidden.vue'
import ChannelThreadsSidebar from './ChannelThreadsSidebar/ChannelThreadsSidebar.vue'

const props = defineProps<{
  channelId: ChannelId
  isSidebarOpenerReady: boolean
  pinnedMessages: Pin[]
  activeViewingUsers: UserId[]
  inactiveViewingUsers: UserId[]
}>()

const sidebarMode = ref<'information' | 'threads'>('information')
const isViewersDetailOpen = ref(false)
const { openSidebar, closeSidebar, shouldShowSidebar } = useSidebar()
const isPageActive = ref(true)
onActivated(() => {
  isPageActive.value = true
})
onDeactivated(() => {
  isPageActive.value = false
})
const isThreadListVisible = computed(
  () =>
    isPageActive.value &&
    shouldShowSidebar.value &&
    sidebarMode.value === 'threads'
)
const channelId = toRef(props, 'channelId')
const {
  listStatesByParentChannelId,
  startSync,
  refresh,
  scheduleRefresh,
  handleListVisibilityChange,
  handleReconnect
} = useChannelThreadListsStore()
const threadListState = computed(
  () =>
    listStatesByParentChannelId.value.get(channelId.value) ?? {
      threads: undefined,
      loading: false,
      failed: false
    }
)
const { messagesMap, fetchMessage } = useMessagesStore()
const requestedParentMessageIds = new Set<MessageId>()
const previewRevision = ref(0)

const retryParentMessagePreviews = () => {
  requestedParentMessageIds.clear()
  previewRevision.value++
}

watch(
  () => (isPageActive.value ? channelId.value : undefined),
  (id, _, onCleanup) => {
    if (id !== undefined) onCleanup(startSync(id, isThreadListVisible.value))
  },
  { immediate: true }
)
watch([channelId, isThreadListVisible], ([id, visible]) => {
  handleListVisibilityChange(id, visible)
  if (visible) retryParentMessagePreviews()
})
useMittListener(wsListener, 'THREAD_CREATED', () => {
  scheduleRefresh(channelId.value)
})
useMittListener(wsListener, 'THREAD_UPDATED', ({ id }) => {
  scheduleRefresh(channelId.value, { updatedThreadId: id })
})
useMittListener(wsListener, 'reconnect', () => {
  handleReconnect(channelId.value)
  if (isThreadListVisible.value) retryParentMessagePreviews()
})

const fetchParentMessage = async (messageId: MessageId) => {
  if (
    !isThreadListVisible.value ||
    messagesMap.value.has(messageId) ||
    requestedParentMessageIds.has(messageId)
  )
    return
  requestedParentMessageIds.add(messageId)
  try {
    await fetchMessage({ messageId })
  } catch {
    // タブの再表示や再接続で抜粋の取得を再試行する。
  }
}

const openInformationViewers = () => {
  sidebarMode.value = 'information'
  isViewersDetailOpen.value = true
  openSidebar()
}
</script>

<style lang="scss" module>
.panel {
  position: relative;
  height: 100%;
}

// The mobile drawer clips content outside its 320px width.
[data-is-mobile] {
  .panel {
    padding-top: 56px;
  }
}
</style>
