<template>
  <div
    ref="root"
    :class="$style.root"
    data-testid="messages-scroll"
    @scroll.passive="schedule"
    @wheel.passive="reveal"
    @pointerdown="reveal"
    @keydown="reveal"
  >
    <div
      data-testid="channel-viewport"
      :class="$style.viewport"
      :style="{
        height: `${totalSize}px`,
        visibility: revealed || !messageIds.length ? undefined : 'hidden'
      }"
    >
      <MessagesScrollerSeparator
        v-if="!busy && !messageIds.length"
        title="これ以上メッセージはありません"
        :class="$style.noMoreSeparator"
      />
      <div
        v-for="row in rows"
        v-show="row.index >= 0"
        :key="row.id"
        :ref="element => measureElement(element as HTMLElement | null)"
        :data-index="row.index"
        :data-message-id="row.id"
        :class="$style.row"
        :style="{ transform: `translateY(${row.start}px)` }"
      >
        <MessagesScrollerSeparator
          v-if="row.index === 0 && !hasOlder"
          title="これ以上メッセージはありません"
          :class="$style.noMoreSeparator"
        />
        <slot :message-id="row.id" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, toRef, watch } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import type { MessageId } from '/@/types/entity-ids'

import MessagesScrollerSeparator from './MessagesScrollerSeparator.vue'
import { useInitialLayout } from './composables/useInitialLayout'
import { useMessageVirtualizer } from './composables/useMessageVirtualizer'

const props = defineProps<{
  messageIds: readonly MessageId[]
  entryMessageId?: MessageId
  retainedId?: MessageId
  hasOlder: boolean
  hasNewer: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  load: [direction: 'older' | 'newer']
}>()

const root = shallowRef<HTMLElement | null>(null)
const { virtualizer, active, deferred, measureElement } = useMessageVirtualizer(
  root,
  () => props.messageIds,
  toRef(props, 'retainedId'),
  () => props.hasNewer,
  props.entryMessageId
)

// 編集中の行が履歴の保持範囲から外れてもエディターの下書きを維持する。
const retained = computed<MessageId | undefined>(previous => {
  const id = props.retainedId
  return id && (previous === id || props.messageIds.includes(id))
    ? id
    : undefined
})

const { revealed, reveal } = useInitialLayout(
  root,
  () => active.value && props.messageIds.length > 0
)

const rows = computed(() => {
  const items = virtualizer.value
    .getVirtualItems()
    .flatMap(({ index, start }) => {
      const id = props.messageIds[index]
      return id ? [{ index, start: start - deferred.value, id }] : []
    })

  if (retained.value && !props.messageIds.includes(retained.value)) {
    items.push({ index: -1, start: 0, id: retained.value })
  }

  return items
})

const totalSize = computed(
  () => virtualizer.value.getTotalSize() - deferred.value
)

const frame = createAnimationFrameController()
const schedule = () =>
  frame.request(() => {
    const el = root.value
    if (
      !el?.clientHeight ||
      !active.value ||
      !revealed.value ||
      props.busy ||
      !props.messageIds.length
    ) {
      return
    }

    const threshold = 10
    if (props.hasOlder && el.scrollTop + deferred.value < threshold) {
      emit('load', 'older')
    } else if (
      props.hasNewer &&
      el.scrollHeight - el.scrollTop - el.clientHeight < threshold
    ) {
      emit('load', 'newer')
    }
  })

watch(
  [
    rows,
    totalSize,
    active,
    revealed,
    () => props.busy,
    () => props.hasOlder,
    () => props.hasNewer
  ],
  schedule,
  { flush: 'post' }
)
useResizeObserver(root, schedule)
onScopeDispose(frame.cancel)

defineExpose({ schedule })
</script>

<style lang="scss" module>
.root {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: none;
  scrollbar-gutter: stable;
  contain: var(--contain-strict);
  overflow-anchor: none;
}

.viewport {
  position: relative;
  min-height: 100%;
}

.row {
  position: absolute;
  inset: 0 0 auto;
  display: flex;
  flex-direction: column;
}

.noMoreSeparator {
  @include color-ui-secondary;
}
</style>
