<template>
  <CollapseContent>
    <DraftListDetailsPanelChannel
      v-for="[channelId, state] in inputChannels"
      :key="channelId"
      :class="$style.channel"
      :state="state"
      :channel-id="channelId"
    />
    <DraftListDetailsPanelChannel
      v-for="[parentMessageId, draft] in threadDrafts"
      :key="`thread-draft:${parentMessageId}`"
      :class="$style.channel"
      :state="draft"
      :channel-id="draft.parentChannelId"
      :parent-message-id="parentMessageId"
    />
  </CollapseContent>
</template>

<script lang="ts" setup>
import type {
  MessageInputState,
  ThreadDraft
} from '/@/store/ui/messageInputStateStore'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import CollapseContent from '../CollapseContent.vue'
import DraftListDetailsPanelChannel from './DraftListDetailsPanelChannel.vue'

defineProps<{
  inputChannels: Array<[ChannelId, MessageInputState]>
  threadDrafts: Map<MessageId, ThreadDraft>
}>()
</script>

<style lang="scss" module>
.channel {
  margin: 8px 0;
  &:first-child {
    margin-top: 0;
  }
  &:last-child {
    margin-bottom: 0;
  }
}
</style>
