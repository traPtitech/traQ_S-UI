<template>
  <div
    :class="$style.container"
    @dragstart.stop="onDragStart"
    @dragover.prevent.stop="onDragOver"
    @drop.prevent.stop="onDrop"
  >
    <ChannelViewContentFileUploadOverlay
      v-if="canDrop"
      :class="$style.fileUploadOverlay"
    />
    <slot>
      <ChannelViewContentMain
        :key="renderKey"
        :channel-id="channelId"
        :entry-message-id="entryMessageId"
        :pinned-messages="pinnedMessages"
        :typing-users="typingUsers"
        :show-thread-button="showThreadButton"
      />
    </slot>
  </div>
</template>

<script lang="ts">
import type { Ref } from 'vue'
import { computed, ref, toRef } from 'vue'

import { useDebounceFn, useThrottleFn } from '@vueuse/core'

import { useRenderKey } from '/@/composables/dom/useRenderKey'
import useMessageInputStateAttachment from '/@/composables/messageInputState/useMessageInputStateAttachment'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId, UserId } from '/@/types/entity-ids'

const { key: renderKey } = useRenderKey('messages')

const useDragDrop = (channelId: Ref<ChannelId>) => {
  const { addErrorToast } = useToastStore()
  const { addTextToLast, addAttachment } = useMessageInputStateAttachment(
    channelId,
    addErrorToast
  )

  // itemsはsafariには存在しない
  const hasFilesOrItems = (dt: DataTransfer) =>
    dt.files.length > 0 || dt.items?.length > 0

  const isDragging = ref(false)
  /** ドラッグがtraQの画面からスタートしたかどうか */
  const isDragStartInside = ref(false)
  const canDrop = computed(() => isDragging.value && !isDragStartInside.value)

  const onDrop = async (event: DragEvent) => {
    const droppable = canDrop.value // isDraggingなどに依存しているので退避しておく
    isDragging.value = false
    isDragStartInside.value = false

    if (droppable && event.dataTransfer) {
      const result = await getTextOrFile(event.dataTransfer)
      if (result) {
        if (typeof result === 'string') {
          addTextToLast(result)
        } else {
          for (const file of result) {
            await addAttachment(file)
          }
        }
      }
    }
  }
  const onDragStart = (_event: DragEvent) => {
    isDragStartInside.value = true
  }

  /** ドラッグ終了判定するまでにdragoverが何ms開けばいいか */
  const dragoverResetDurationMs = 150
  const resetDraggingState = useDebounceFn(() => {
    isDragging.value = false
    isDragStartInside.value = false
  }, dragoverResetDurationMs)

  const onDragOver = useThrottleFn((event: DragEvent) => {
    if (event.dataTransfer && hasFilesOrItems(event.dataTransfer)) {
      isDragging.value = true
    }

    resetDraggingState()
  }, 50)

  return {
    canDrop,
    onDrop,
    onDragStart,
    onDragOver
  }
}
</script>

<script lang="ts" setup>
import type { Pin } from '@traptitech/traq'

import { getTextOrFile } from '/@/lib/dom/dataTransfer'

import ChannelViewContentFileUploadOverlay from './ChannelViewContentFileUploadOverlay.vue'
import ChannelViewContentMain from './ChannelViewContentMain.vue'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: ChannelId
  pinnedMessages: Pin[]
  typingUsers: UserId[]
  showThreadButton?: boolean
}>()

const { canDrop, onDrop, onDragStart, onDragOver } = useDragDrop(
  toRef(props, 'channelId')
)
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  display: flex;
  flex-direction: row;
  position: relative;
  height: 100%;
  background: var(--specific-main-view-background);
}

.fileUploadOverlay {
  position: absolute;
  width: 100%;
  height: 100%;
  top: 0;
  left: 0;
  z-index: $z-index-file-upload-overlay;
}

.header {
  font: {
    size: 30px;
    weight: bold;
  }
}
</style>
