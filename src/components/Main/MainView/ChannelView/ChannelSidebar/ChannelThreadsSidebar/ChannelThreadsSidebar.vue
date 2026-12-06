<template>
  <PrimaryViewSidebarPage :show-close-button="false">
    <template #header>
      <SidebarHeader text="スレッド" />
    </template>
    <template #content>
      <div :class="$style.container">
        <ChannelThreadsSidebarDefaultNotification :channel-id="channelId" />
        <ChannelThreadsSidebarList
          v-bind="props"
          @retry="emit('retry')"
          @request-parent-message="emit('requestParentMessage', $event)"
        />
      </div>
    </template>
  </PrimaryViewSidebarPage>
</template>

<script lang="ts" setup>
import PrimaryViewSidebarPage from '/@/components/Main/MainView/PrimaryViewSidebar/PrimaryViewSidebarPage.vue'
import SidebarHeader from '/@/components/Main/MainView/PrimaryViewSidebar/SidebarHeader.vue'
import type { ChannelThreadListState } from '/@/store/entities/channelThreadLists'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import ChannelThreadsSidebarDefaultNotification from './ChannelThreadsSidebarDefaultNotification.vue'
import ChannelThreadsSidebarList from './ChannelThreadsSidebarList.vue'

const props = defineProps<{
  channelId: ChannelId
  threadListState: ChannelThreadListState
  previewRevision?: number
}>()
const emit = defineEmits<{
  retry: []
  requestParentMessage: [messageId: MessageId]
}>()
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
</style>
