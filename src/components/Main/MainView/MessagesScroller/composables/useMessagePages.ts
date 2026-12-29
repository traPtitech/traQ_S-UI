import { type Ref, shallowRef, watch } from 'vue'

import type { Virtualizer } from '@tanstack/vue-virtual'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import type { MessageId } from '/@/types/entity-ids'

const PAGE_SIZE = 30
const SCROLL_BATCH_SIZE = 3
const ROWS_PER_FRAME = 2

// end は保持範囲の直後のインデックス。
interface Range {
  start: number
  end: number
}

export const pageBounds = (first: number, last: number, count: number) => ({
  start: Math.max(0, (Math.floor(first / PAGE_SIZE) - 1) * PAGE_SIZE),
  end: Math.min(count, (Math.floor(last / PAGE_SIZE) + 2) * PAGE_SIZE)
})

// 操作が先読みを追い越したときも、1行ごとの再描画を避ける。
export const requiredRows = (first: number, last: number, count: number) => ({
  start: Math.floor(first / SCROLL_BATCH_SIZE) * SCROLL_BATCH_SIZE,
  end: Math.min(
    count,
    Math.ceil((last + 1) / SCROLL_BATCH_SIZE) * SCROLL_BATCH_SIZE
  )
})

// 遠くへジャンプしたときの描画負荷を抑えるため、移動先の周辺だけを残す。
export const retainPages = (
  previous: Range,
  required: Range,
  bounds: Range
) => {
  if (previous.end <= required.start || previous.start >= required.end) {
    return required
  }

  return {
    start: Math.max(bounds.start, Math.min(previous.start, required.start)),
    end: Math.min(bounds.end, Math.max(previous.end, required.end))
  }
}

export const useMessagePages = (
  virtualizer: Ref<Virtualizer<HTMLElement, HTMLElement>>,
  ids: () => readonly MessageId[],
  ready: () => boolean
) => {
  const rendered = shallowRef<Range>({ start: 0, end: 0 })
  const frame = createAnimationFrameController()

  watch(
    [virtualizer, ids, ready],
    ([instance, messages, canFill], [, previous], onCleanup) => {
      onCleanup(frame.cancel)

      const items = instance.getVirtualItems()
      const first = items[0]
      const last = items.at(-1)
      const range = instance.range

      if (!first || !last || !range) {
        rendered.value = { start: 0, end: 0 }
        return
      }

      const bounds = pageBounds(
        range.startIndex,
        range.endIndex,
        messages.length
      )

      const required = requiredRows(first.index, last.index, messages.length)
      let current = rendered.value

      // 履歴の追加でインデックスが変わっても保持済みの投稿を引き継ぐ。
      if (previous && previous !== messages) {
        const id = previous[current.start]
        const index = id ? messages.indexOf(id) : -1

        current =
          index < 0
            ? required
            : {
                start: index,
                end: index + current.end - current.start
              }
      }

      const next = retainPages(current, required, bounds)
      if (
        next.start !== rendered.value.start ||
        next.end !== rendered.value.end
      ) {
        rendered.value = next
      }

      if (!canFill || instance.isScrolling) return

      // スクロール中の負荷を抑えるため、画面外の投稿は操作後に少しずつ描画する。
      const fill = () => {
        if (instance.isScrolling || !ready()) return

        const { start, end } = rendered.value
        const before = Math.min(
          start - bounds.start,
          end === bounds.end ? ROWS_PER_FRAME : 1
        )
        const after = Math.min(bounds.end - end, ROWS_PER_FRAME - before)

        if (!before && !after) return

        rendered.value = { start: start - before, end: end + after }
        frame.request(fill)
      }

      frame.request(fill)
    },
    { immediate: true }
  )

  return rendered
}
