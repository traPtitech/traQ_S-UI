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

import { useVirtualizer } from '@tanstack/vue-virtual'
import { useResizeObserver } from '@vueuse/core'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import { measureElementHeight, measureRow } from '/@/lib/dom/measureRow'
import type { MessageId } from '/@/types/entity-ids'

import { getRenderRange } from '../messageScroll'
import {
  FOLLOW_THRESHOLD,
  useMessageScrollAnchor
} from './useMessageScrollAnchor'
import { useMessageScrollCorrection } from './useMessageScrollCorrection'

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
  const anchor = useMessageScrollAnchor(root, ids, hasNewer, entryId)
  const { motion, deferred, observeOffset, scrollToFn } =
    useMessageScrollCorrection(
      active,
      (range, previousOffset) => {
        if (!active.value) return
        anchor.onMovement(range, previousOffset)
        anchor.onScroll()
      },
      () => {
        if (anchor.followPending) nextTick(position)
      }
    )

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
        // ジャンプ先が末尾に近くても、画像の読み込みで末尾に引き寄せない。
        scrollEndThreshold: anchor.isFollowing ? FOLLOW_THRESHOLD : -1,
        paddingStart: 12,
        paddingEnd: 24,
        scrollPaddingStart: height.value / 3,
        overscan: 6,
        measureElement: (element, entry, instance) => {
          if (entry && anchor.prependIndex !== undefined) {
            anchor.onMeasure(instance.indexFromElement(element))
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
          const { startIndex, endIndex } = getRenderRange(
            range,
            range.overscan,
            range.count
          )

          const indexes = Array.from(
            { length: endIndex - startIndex + 1 },
            (_, i) => startIndex + i
          )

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
    const offset = instance.scrollOffset ?? 0
    const aboveViewport = instance.itemSizeCache.has(item.key)
      ? item.end <= offset
      : item.start < offset

    return anchor.shouldAdjust(item.index, aboveViewport)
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
    anchor.followLatest()
    virtualizer.value.scrollToEnd()
  }

  // アンカー自体が消えた場合だけ隣の行を使う。通常の行高補正は Virtual に任せる。
  const capture = () => {
    const instance = virtualizer.value
    const offset = instance.scrollOffset ?? 0
    const index = instance.range?.startIndex
    const items = instance.getVirtualItems()
    if (index === undefined) return []

    return [index, index + 1, index - 1].flatMap(i => {
      const row = items.find(item => item.index === i)
      return row && typeof row.key === 'string'
        ? [{ id: row.key, offset: row.start - offset }]
        : []
    })
  }

  let saved: ReturnType<typeof capture> = []

  // Virtual が次のキー列で計測を更新する前に旧位置を記録する。
  watch(
    ids,
    (current, previous) => {
      if (!current.length) {
        saved = []
        return
      }

      if (
        !active.value ||
        anchor.isFollowing ||
        current.length >= previous.length
      ) {
        return
      }

      const candidates = capture()
      const first = candidates[0]
      if (first && !current.includes(first.id)) saved = candidates
    },
    { flush: 'sync' }
  )

  const position = () => {
    if (!active.value || !height.value || !ids().length) return

    if (saved.length) {
      const match = saved.find(row => ids().includes(row.id))
      saved = []

      if (match) {
        const row = virtualizer.value.measurementsCache[ids().indexOf(match.id)]
        if (row) {
          virtualizer.value.scrollToOffset(row.start - match.offset)
          return
        }
      }
    }

    const target = anchor.nextTarget(motion.direction === 'up')
    if (target?.type === 'entry') {
      virtualizer.value.scrollToIndex(target.index, { align: 'start' })
    } else if (target?.type === 'latest') {
      scrollToLatest()
    }
  }

  watch(
    ids,
    (current, previous) => {
      // 同日の履歴を追加すると旧先頭の日付区切りが消えるため、本文の位置を保つ。
      const first = previous[0]
      const index = anchor.prependIndex
      const row = first ? virtualizer.value.elementsCache.get(first) : undefined
      if (
        index !== undefined &&
        current[index] === first &&
        row?.isConnected &&
        active.value &&
        root.value?.clientHeight
      ) {
        virtualizer.value.resizeItem(index, measureElementHeight(row))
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

  onDeactivated(() => {
    active.value = false
    motion.reset()
    saved = anchor.isFollowing ? [] : capture()
  })

  onActivated(() => {
    if (active.value) return
    active.value = true
    nextTick(position)
  })

  return {
    virtualizer,
    active,
    deferred,
    measureElement,
    averageRowHeight,
    motion,
    scrollToLatest
  }
}
