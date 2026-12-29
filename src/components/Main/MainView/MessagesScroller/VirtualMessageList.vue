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
        v-if="synchronized && !messageIds.length"
        title="これ以上メッセージはありません"
        :class="$style.noMoreSeparator"
      />
      <div
        :class="$style.block"
        :style="{ transform: `translateY(${blockStart}px)` }"
      >
        <div
          v-for="row in rows"
          v-show="row.index >= 0"
          :key="row.id"
          :ref="element => measureElement(element as HTMLElement | null)"
          :data-index="row.index"
          :data-message-id="row.id"
          :class="$style.row"
          :style="row.style"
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
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, provide, shallowRef, watch } from 'vue'

import { useMutationObserver, useResizeObserver } from '@vueuse/core'

import { showMessageEmbeddings } from '/@/composables/message/useRenderedMessage'
import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import type { MessageId } from '/@/types/entity-ids'

import MessagesScrollerSeparator from './MessagesScrollerSeparator.vue'
import { useInitialLayout } from './composables/useInitialLayout'
import { useMessagePages } from './composables/useMessagePages'
import { useMessageVirtualizer } from './composables/useMessageVirtualizer'
import { getPrefetchPlan, getPreparationIds } from './messageScroll'
import { createPrefetchLogger } from './prefetchLogger'

const props = defineProps<{
  messageIds: readonly MessageId[]
  maxPageSize: number
  entryMessageId?: MessageId
  retainedId?: MessageId
  synchronized: boolean
  hasOlder: boolean
  hasNewer: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  load: [direction: 'older' | 'newer', limit: number]
  prepare: [ids: MessageId[]]
  anchor: [id: MessageId]
  latestVisible: [messageId: MessageId | undefined]
}>()

const root = shallowRef<HTMLElement | null>(null)
const {
  virtualizer,
  averageRowHeight,
  active,
  motion,
  deferred,
  measureElement,
  scrollToLatest
} = useMessageVirtualizer(
  root,
  () => props.messageIds,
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

// 初期位置への移動前も本文は計測し、仮の表示範囲での埋め込みの取得だけを保留する。
const reachedEntry = computed<boolean>(previous => {
  if (previous || revealed.value) return true

  const entry = props.entryMessageId
  const target =
    entry && props.messageIds.includes(entry) ? entry : props.messageIds.at(-1)

  return virtualizer.value.getVirtualItems().some(item => item.key === target)
})

provide(showMessageEmbeddings, reachedEntry)

const pages = useMessagePages(
  virtualizer,
  () => props.messageIds,
  () => active.value && revealed.value
)

const pageOffset = computed(() => {
  const instance = virtualizer.value

  // 保持範囲の先頭位置を読む前に、最新の計測結果をキャッシュへ反映する。
  instance.getVirtualItems()

  return instance.measurementsCache[pages.value.start]?.start ?? 0
})

const blockStart = computed(() => pageOffset.value - deferred.value)

interface MessageRow {
  id: MessageId
  index: number
  style?: { position: 'absolute'; insetInline: number; top: string }
}

// 同じ親の下で通常フローに並べ、履歴が増減しても各投稿の DOM を維持する。
const rows = computed<MessageRow[]>(() => {
  const { start, end } = pages.value
  const editing = retained.value
  const messages = props.messageIds
  const rows: MessageRow[] = []

  for (let index = start; index < end; index++) {
    const id = messages[index]
    if (id) rows.push({ id, index })
  }

  // ブロックの外に出たエディターだけを通常フローから外し、下書きと高さを保つ。
  if (editing && !rows.some(row => row.id === editing)) {
    const index = messages.indexOf(editing)
    const offset = virtualizer.value.measurementsCache[index]?.start ?? 0
    const top = offset - pageOffset.value

    rows.push({
      id: editing,
      index,
      style: { position: 'absolute', insetInline: 0, top: `${top}px` }
    })
  }

  return rows
})

const totalSize = computed(
  () => virtualizer.value.getTotalSize() - deferred.value
)
const farFromBottom = shallowRef(false)
const frame = createAnimationFrameController()
const logPrefetch = createPrefetchLogger()

const update = () => {
  const el = root.value
  if (
    !active.value ||
    !props.synchronized ||
    !el?.clientHeight ||
    !reachedEntry.value
  ) {
    emit('latestVisible', undefined)
    return
  }

  const range = virtualizer.value.range
  const anchor = range && props.messageIds[range.startIndex]
  if (anchor) emit('anchor', anchor)

  if (revealed.value && range) {
    emit(
      'prepare',
      getPreparationIds(props.messageIds, range, pages.value, motion.direction)
    )
  }

  const distance = el.scrollHeight - el.scrollTop - el.clientHeight
  const last = props.messageIds.at(-1)
  const lastRow = last ? virtualizer.value.elementsCache.get(last) : undefined
  const bounds = el.getBoundingClientRect()
  const bottom = lastRow?.getBoundingClientRect().bottom
  const visible =
    revealed.value &&
    !props.hasNewer &&
    bottom !== undefined &&
    bottom <= bounds.bottom + 1 &&
    bottom > bounds.top &&
    !lastRow?.querySelector('[aria-busy="true"]')

  emit('latestVisible', visible ? last : undefined)
  farFromBottom.value = props.hasNewer || distance > el.clientHeight

  const debug = window.debugMessageScroll === true
  if (props.busy && !debug) return

  const height = el.clientHeight
  const olderDistance = el.scrollTop + deferred.value
  const plan = getPrefetchPlan(motion, {
    height,
    averageRowHeight: averageRowHeight.value,
    maxPageSize: props.maxPageSize,
    older: props.hasOlder ? olderDistance : Infinity,
    newer: props.hasNewer ? distance : Infinity
  })

  if (debug) logPrefetch(plan, motion, el, deferred.value, props.busy)
  if (!props.busy && plan.load) emit('load', plan.load, plan.fetchLimit)
}

const schedule = () => frame.request(update)

watch(
  [
    rows,
    totalSize,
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
useResizeObserver(root, schedule)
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
  contain: var(--contain-strict);
  overflow-anchor: none;
}

.viewport {
  position: relative;
  min-height: 100%;
}

.block {
  position: absolute;
  inset: 0 0 auto;
}

.row {
  display: flex;
  flex-direction: column;
}

.noMoreSeparator {
  @include color-ui-secondary;
}
</style>
