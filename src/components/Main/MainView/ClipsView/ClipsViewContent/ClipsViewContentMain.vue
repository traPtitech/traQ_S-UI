<template>
  <div :class="$style.container">
    <TimelineView :timeline="timeline">
      <template #default="{ messageId }">
        <ClipElement :class="$style.element" :message-id="messageId" />
      </template>
    </TimelineView>
  </div>
</template>

<script lang="ts" setup>
import { useClipsTimeline } from '/@/composables/message/useTimeline'
import type { ClipFolderId } from '/@/types/entity-ids'

import ClipElement from '../../MessageElement/ClipElement.vue'
import TimelineView from '../../MessagesScroller/TimelineView.vue'

const props = defineProps<{ clipFolderId: ClipFolderId }>()
const timeline = useClipsTimeline(props.clipFolderId)
</script>

<style lang="scss" module>
.container {
  position: relative;
  height: 100%;
}

.element {
  margin: 4px 0;
  contain: content;
}
</style>
