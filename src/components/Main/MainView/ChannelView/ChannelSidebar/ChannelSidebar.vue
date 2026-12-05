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
          @retry="refresh"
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

import { computed, ref, toRef, watch } from 'vue'

import PrimaryViewSidebar from '/@/components/Main/MainView/PrimaryViewSidebar/PrimaryViewSidebar.vue'
import useSidebar from '/@/composables/mainView/useSidebar'
import useMittListener from '/@/composables/utils/useMittListener'
import { wsListener } from '/@/lib/websocket'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId, UserId } from '/@/types/entity-ids'

import ChannelInformationSidebar from './ChannelInformationSidebar/ChannelInformationSidebar.vue'
import ChannelSidebarControls from './ChannelSidebarControls.vue'
import ChannelSidebarHidden from './ChannelSidebarHidden.vue'
import ChannelThreadsSidebar from './ChannelThreadsSidebar/ChannelThreadsSidebar.vue'
import useChannelThreadList from './useChannelThreadList'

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
const isThreadListVisible = computed(
  () => shouldShowSidebar.value && sidebarMode.value === 'threads'
)
const channelId = toRef(props, 'channelId')
const { threadListState, refresh, cancelRefresh } =
  useChannelThreadList(channelId)
const { messagesMap, fetchMessage } = useMessagesStore()
const requestedParentMessageIds = new Set<MessageId>()
const previewRevision = ref(0)

const refreshThreadSidebar = () => {
  previewRevision.value++
  requestedParentMessageIds.clear()
  void refresh()
}

watch([channelId, isThreadListVisible], ([, visible]) => {
  if (visible) refreshThreadSidebar()
})
useMittListener(wsListener, 'reconnect', () => {
  cancelRefresh()
  if (isThreadListVisible.value) refreshThreadSidebar()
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
