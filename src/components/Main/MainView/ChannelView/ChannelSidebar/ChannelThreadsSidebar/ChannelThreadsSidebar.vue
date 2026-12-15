<template>
  <PrimaryViewSidebarPage :show-close-button="false">
    <template #header>
      <SidebarHeader text="スレッド" />
    </template>
    <template #content>
      <div :class="$style.container">
        <ChannelThreadsSidebarNotification />
        <ChannelThreadsSidebarList v-bind="props" @retry="emit('retry')" />
      </div>
    </template>
  </PrimaryViewSidebarPage>
</template>

<script lang="ts" setup>
import PrimaryViewSidebarPage from '/@/components/Main/MainView/PrimaryViewSidebar/PrimaryViewSidebarPage.vue'
import SidebarHeader from '/@/components/Main/MainView/PrimaryViewSidebar/SidebarHeader.vue'
import type { ThreadListState } from '/@/store/domain/threadList'
import type { ChannelId } from '/@/types/entity-ids'

import ChannelThreadsSidebarList from './ChannelThreadsSidebarList.vue'
import ChannelThreadsSidebarNotification from './ChannelThreadsSidebarNotification.vue'

const props = defineProps<{
  channelId: ChannelId
  threadListState: ThreadListState
}>()
const emit = defineEmits<{
  retry: []
}>()
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
</style>
