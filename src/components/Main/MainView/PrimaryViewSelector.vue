<template>
  <ChannelView
    v-if="primaryView.type === 'channel'"
    :is-ready="isReady"
    :channel-id="primaryView.channelId"
    :entry-message-id="primaryView.entryMessageId"
  />
  <ThreadView
    v-else-if="primaryView.type === 'thread'"
    :is-ready="isReady"
    :channel-id="primaryView.channelId"
    :entry-message-id="primaryView.entryMessageId"
  />
  <ThreadDraftView
    v-else-if="primaryView.type === 'thread-draft'"
    :key="primaryView.parentMessageId"
    :is-ready="isReady"
    :parent-channel-id="primaryView.channelId"
    :parent-message-id="primaryView.parentMessageId"
  />
  <DMView
    v-else-if="primaryView.type === 'dm'"
    :is-ready="isReady"
    :channel-id="primaryView.channelId"
    :entry-message-id="primaryView.entryMessageId"
    :user-name="primaryView.userName"
  />
  <ClipsView
    v-else-if="primaryView.type === 'clips'"
    :is-ready="isReady"
    :clip-folder-id="primaryView.clipFolderId"
  />
  <NullView v-else />
</template>

<script lang="ts" setup>
import { useMainViewStore } from '/@/store/ui/mainView'

import ChannelView from './ChannelView/ChannelView.vue'
import ClipsView from './ClipsView/ClipsView.vue'
import DMView from './DMView/DMView.vue'
import NullView from './NullView/NullView.vue'
import ThreadDraftView from './ThreadView/ThreadDraftView.vue'
import ThreadView from './ThreadView/ThreadView.vue'

const { primaryView } = useMainViewStore()

defineProps<{
  isReady: boolean
}>()
</script>

<style lang="scss" module>
.primaryContainer {
  display: flex;
  height: 100%;
}

.primary {
  min-width: 0;
  width: 100%;
}

.sidebar {
  height: 100%;
  flex-shrink: 0;
  z-index: $z-index-sidebar;
}
</style>
