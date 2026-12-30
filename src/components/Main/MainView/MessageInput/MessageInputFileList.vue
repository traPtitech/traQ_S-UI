<template>
  <div v-if="attachments.length > 0" :class="$style.container">
    <MessageInputFileListItem
      v-for="(attachment, i) in attachments"
      :key="i"
      :attachment="attachment"
      :class="$style.element"
      @item-remove="emit('remove', i)"
    />
  </div>
</template>

<script lang="ts" setup>
import type { Attachment } from '/@/store/ui/messageInputStateStore'

import MessageInputFileListItem from './MessageInputFileListItem.vue'

defineProps<{
  attachments: readonly Attachment[]
}>()

const emit = defineEmits<{
  (e: 'remove', index: number): void
}>()
</script>

<style lang="scss" module>
$attachment-height: 88px;
$padding-top: 4px;

.container {
  width: 100%;
  display: flex;
  padding-top: $padding-top;
  min-block-size: calc($padding-top + $attachment-height + 6px);
  overflow-x: auto;
}
.element {
  block-size: $attachment-height;
  margin: 0 8px;
  &:first-child {
    margin-left: 0;
  }
  &:last-child {
    margin-right: 0;
  }
}
</style>
