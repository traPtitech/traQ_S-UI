<template>
  <div
    ref="root"
    :class="$style.root"
    data-testid="messages-scroll"
    @scroll.passive="onScroll"
    @wheel.passive="reveal"
    @pointerdown="reveal"
    @keydown="reveal"
  >
    <div
      ref="viewport"
      data-testid="channel-viewport"
      :class="$style.viewport"
      :style="{
        visibility: revealed || !messageIds.length ? undefined : 'hidden'
      }"
    >
      <MessagesScrollerSeparator
        v-if="synchronized && !messageIds.length"
        title="これ以上メッセージはありません"
        :class="$style.noMoreSeparator"
      />
      <div
        v-for="row in rows"
        v-show="row.index >= 0"
        :key="row.id"
        :data-message-id="row.id"
        :class="$style.row"
      >
        <MessagesScrollerSeparator
          v-if="row.index === 0 && !hasOlder"
          title="これ以上メッセージはありません"
          :class="$style.noMoreSeparator"
        />
        <slot :message-id="row.id" :previous-id="messageIds[row.index - 1]" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, provide, shallowRef, watch } from 'vue'

import { useMutationObserver } from '@vueuse/core'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import type { MessageId } from '/@/types/entity-ids'

import MessagesScrollerSeparator from './MessagesScrollerSeparator.vue'
import { useInitialLayout } from './composables/useInitialLayout'
import { useNativeMessageScroll } from './composables/useNativeMessageScroll'
import {
  type PageDirection,
  type WaitForScroll,
  getPrefetchPlan,
  getScrollPosition,
  messageScrollingKey
} from './messageScroll'
import { createPrefetchLogger } from './prefetchLogger'

const props = defineProps<{
  messageIds: readonly MessageId[]
  entryMessageId?: MessageId
  retainedId?: MessageId
  synchronized: boolean
  hasOlder: boolean
  hasNewer: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  load: [direction: PageDirection, limit: number, wait: WaitForScroll]
  anchor: [id: MessageId]
  latestVisible: [messageId: MessageId | undefined]
}>()

const root = shallowRef<HTMLElement | null>(null)
const viewport = shallowRef<HTMLElement | null>(null)
const frame = createAnimationFrameController()
const schedule = () => frame.request(update)

const {
  active,
  motion,
  onScroll,
  scrollToLatest,
  getFirstId,
  isLastRowVisible
} = useNativeMessageScroll(root, viewport, props, schedule)

provide(
  messageScrollingKey,
  computed(() => motion.direction !== undefined)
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
  const items = props.messageIds.map((id, index) => ({ id, index }))

  if (retained.value && !props.messageIds.includes(retained.value)) {
    items.push({ index: -1, id: retained.value })
  }

  return items
})

const farFromBottom = shallowRef(false)
const logPrefetch = createPrefetchLogger()

const update = () => {
  const el = root.value
  if (!active.value || !props.synchronized || !el?.clientHeight) {
    emit('latestVisible', undefined)
    return
  }

  const anchor = getFirstId()
  if (anchor) emit('anchor', anchor)

  const position = getScrollPosition(el)
  const last = props.messageIds.at(-1)
  const visible = revealed.value && !props.hasNewer && isLastRowVisible()

  emit('latestVisible', visible ? last : undefined)
  farFromBottom.value = props.hasNewer || position.newer > position.height

  const debug = window.debugMessageScroll === true
  if (props.busy && !debug) return

  if (!props.hasOlder) position.older = Infinity
  if (!props.hasNewer) position.newer = Infinity

  const plan = getPrefetchPlan(
    position,
    motion.direction,
    el.scrollHeight / Math.max(1, props.messageIds.length)
  )

  if (debug) logPrefetch(plan, motion, el, props.busy)

  const edge = plan.load
  if (!props.busy && edge) {
    emit('load', edge, plan.fetchLimit, signal =>
      motion.waitForScroll(edge, getScrollPosition(el), signal)
    )
  }
}

watch(
  [
    rows,
    active,
    revealed,
    () => props.busy,
    () => props.synchronized,
    () => props.hasOlder,
    () => props.hasNewer
  ],
  schedule,
  { flush: 'post', immediate: true }
)

useMutationObserver(root, schedule, {
  subtree: true,
  attributeFilter: ['aria-busy']
})

onScopeDispose(frame.cancel)

defineExpose({ scrollToLatest, farFromBottom })
</script>

<style lang="scss" module>
.root {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: none;
  scrollbar-gutter: stable;
  backface-visibility: hidden;
  contain: var(--contain-strict);
  overflow-anchor: none;
}

.viewport {
  padding: 12px 0 24px;
}

.row {
  display: flex;
  flex-direction: column;
}

.noMoreSeparator {
  @include color-ui-secondary;
}
</style>
