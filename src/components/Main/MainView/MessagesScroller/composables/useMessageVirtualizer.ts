import {
  type Ref,
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onScopeDispose,
  onUpdated,
  ref,
  watch
} from 'vue'

import { defaultRangeExtractor, useVirtualizer } from '@tanstack/vue-virtual'
import { useResizeObserver } from '@vueuse/core'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import { measureElementHeight, measureRow } from '/@/lib/dom/measureRow'
import type { MessageId } from '/@/types/entity-ids'

import { useMessageScrollCorrection } from './useMessageScrollCorrection'

const FOLLOW_THRESHOLD = 50
const ESTIMATED_ROW_HEIGHT = 96

export const useMessageVirtualizer = (
  root: Ref<HTMLElement | null>,
  ids: () => readonly MessageId[],
  retainedId: Ref<MessageId | undefined>,
  hasNewer: () => boolean,
  entryId?: MessageId
) => {
  const active = ref(true)
  const height = ref(0)
  let initial = true
  let pinned = !entryId
  let followPending = false
  let prependAnchor: { index: number; measured: boolean } | undefined

  const { motion, deferred, observeOffset, scrollToFn } =
    useMessageScrollCorrection(
      active,
      range => {
        // 初回計測後も画像などで追加行が伸びるため、旧先頭が見えている間は位置を保つ。
        if (!prependAnchor?.measured || !range) return

        const { index } = prependAnchor
        if (index < range.startIndex || index > range.endIndex) {
          prependAnchor = undefined
        }
      },
      () => {
        if (followPending) {
          followPending = false
          nextTick(position)
        }
      }
    )

  watch(ids, (current, previous) => {
    const first = previous[0]
    const index = first ? current.indexOf(first) : -1
    if (index > 0) {
      prependAnchor = { index, measured: false }
      return
    }

    if (prependAnchor) {
      const anchor = previous[prependAnchor.index]
      const next = anchor ? current.indexOf(anchor) : -1
      if (next < 0) prependAnchor = undefined
      else prependAnchor.index = next
    }
  })

  const observationFrame = createAnimationFrameController()
  const pendingRows = new Set<HTMLElement>()
  onScopeDispose(observationFrame.cancel)

  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(
    computed(() => {
      const messages = ids()
      const retained = retainedId.value
        ? messages.indexOf(retainedId.value)
        : -1

      return {
        count: messages.length,
        getScrollElement: () => root.value,
        getItemKey: (index: number) => messages[index] ?? index,
        estimateSize: () => ESTIMATED_ROW_HEIGHT,
        anchorTo: 'end' as const,
        paddingStart: 12,
        paddingEnd: 24,
        scrollPaddingStart: height.value / 3,
        overscan: 6,
        measureElement: (element, entry, instance) => {
          if (
            entry &&
            prependAnchor &&
            instance.indexFromElement(element) < prependAnchor.index
          ) {
            prependAnchor.measured = true
          }

          if (entry && !observationFrame.isActive) {
            observationFrame.request(() => {
              for (const row of pendingRows) {
                if (row.isConnected) instance.measureElement(row)
              }

              pendingRows.clear()
            })
          }

          return measureRow(element, entry, instance)
        },
        useCachedMeasurements: !active.value,
        observeElementOffset: observeOffset,
        scrollToFn,
        rangeExtractor: range => {
          const indexes = defaultRangeExtractor(range)
          if (retained < 0 || indexes.includes(retained)) return indexes

          return [...indexes, retained].sort((a, b) => a - b)
        }
      }
    })
  )

  const averageRowHeight = computed(() => {
    if (!height.value) return ESTIMATED_ROW_HEIGHT

    const instance = virtualizer.value
    let total = 0
    let count = 0

    for (const { key } of instance.getVirtualItems()) {
      const size = instance.itemSizeCache.get(key)
      if (!size) continue

      // 極端に長い投稿が1件あるだけで先読み件数が過小になるのを防ぐ。
      total += Math.min(size, height.value)
      count++
    }

    return count ? total / count : ESTIMATED_ROW_HEIGHT
  })

  virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    _,
    instance
  ) => {
    // 先頭の余白に一部見えている行も、追加前から読んでいた本文より上にある。
    if (prependAnchor) {
      const { index, measured } = prependAnchor
      if (item.index < index || (!measured && item.index === index)) return true
    }

    const offset = instance.scrollOffset ?? 0
    return instance.itemSizeCache.has(item.key)
      ? item.end <= offset
      : item.start < offset
  }

  onUpdated(() => virtualizer.value.measureElement(null))

  const measureElement = (element: HTMLElement | null) => {
    if (!element) return

    if (observationFrame.isActive) {
      pendingRows.add(element)
      return
    }

    virtualizer.value.measureElement(element)
  }

  const scrollToLatest = () => {
    followPending = false
    pinned = true
    virtualizer.value.scrollToEnd()
  }

  const onScroll = () => {
    const el = root.value
    if (!el || !active.value || !el.clientHeight) return

    const atBottom =
      el.scrollHeight - el.clientHeight - el.scrollTop <= FOLLOW_THRESHOLD
    if (!atBottom || !hasNewer()) pinned = atBottom
  }

  const position = () => {
    if (!active.value || !height.value || !ids().length) return

    if (initial) {
      initial = false
      const index = entryId ? ids().indexOf(entryId) : -1
      if (index >= 0) {
        virtualizer.value.scrollToIndex(index, { align: 'start' })
        return
      }
    }

    if (!pinned) return

    // 末尾付近でも遡り始めた操作を新着の追従で止めない。
    if (motion.direction === 'up') followPending = true
    else scrollToLatest()
  }

  watch(
    ids,
    (current, previous) => {
      // 同日の履歴を追加すると旧先頭の日付区切りが消えるため、本文の位置を保つ。
      const first = previous[0]
      const row = first ? virtualizer.value.elementsCache.get(first) : undefined
      if (
        prependAnchor &&
        current[prependAnchor.index] === first &&
        row?.isConnected &&
        active.value &&
        root.value?.clientHeight
      ) {
        virtualizer.value.resizeItem(
          prependAnchor.index,
          measureElementHeight(row)
        )
      }

      // Virtual は計測済みの高さを行の破棄後もキーごとに保持する。
      const retained = new Set(current)
      for (const id of previous) {
        if (!retained.has(id)) virtualizer.value.itemSizeCache.delete(id)
      }

      position()
    },
    { flush: 'post' }
  )
  useResizeObserver(root, () => {
    if (!root.value?.clientHeight || !active.value) return

    height.value = root.value.clientHeight
    nextTick(position)
  })

  let savedOffset = 0
  onDeactivated(() => {
    active.value = false
    motion.reset()
    followPending = false
    savedOffset = virtualizer.value.scrollOffset ?? 0
  })

  onActivated(() => {
    if (active.value) return
    active.value = true

    nextTick(() => {
      if (pinned) scrollToLatest()
      else virtualizer.value.scrollToOffset(savedOffset)
    })
  })

  return {
    virtualizer,
    averageRowHeight,
    active,
    motion,
    deferred,
    measureElement,
    onScroll,
    scrollToLatest
  }
}
