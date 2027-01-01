import {
  type Ref,
  onActivated,
  onDeactivated,
  onMounted,
  onScopeDispose,
  shallowRef,
  watch
} from 'vue'

import { useResizeObserver } from '@vueuse/core'

import type { MessageId } from '/@/types/entity-ids'

import { createScrollMotion, getScrollPosition } from '../messageScroll'

const FOLLOW_THRESHOLD = 50
const SCROLL_END_DELAY = 150

// スクロール時の計測回数を抑えるため、DOM 順に並んだ行を二分探索する。
const firstVisibleRow = (
  count: number,
  top: number,
  bottomAt: (index: number) => number
) => {
  let low = 0
  let high = count

  while (low < high) {
    const mid = Math.floor((low + high) / 2)

    if (bottomAt(mid) <= top) {
      low = mid + 1
    } else {
      high = mid
    }
  }

  return Math.min(low, count - 1)
}

interface Marker {
  id: MessageId
  top: number
}

export const useNativeMessageScroll = (
  root: Ref<HTMLElement | null>,
  viewport: Ref<HTMLElement | null>,
  renderedIds: Readonly<Ref<readonly MessageId[]>>,
  props: {
    entryMessageId?: MessageId
    hasNewer: boolean
  },
  schedule: () => void
) => {
  const active = shallowRef(true)
  const motion = createScrollMotion()
  let initialized = false
  let following = false
  let entry: MessageId | undefined
  let previousFirst: MessageId | undefined
  let firstId: MessageId | undefined
  let markers: Marker[] = []
  let baseline = 0
  let maxScrollTop = 0
  let pendingFollow = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const rowAt = (index: number) => viewport.value?.children.item(index)

  // 過去ログの追加で同日の区切りが消えても本文を基準にする。
  const contentAt = (index: number) => {
    const row = rowAt(index)
    return row?.lastElementChild ?? row
  }

  // スクロールだけでは変わらない一覧内の座標を、次のレイアウト変更まで再利用する。
  const offsets = new Map<Element, { top: number; bottom: number }>()

  const boundsOf = (el: HTMLElement, row: Element) => {
    const cached = offsets.get(row)
    if (cached) return cached

    const rect = row.getBoundingClientRect()
    const origin = el.getBoundingClientRect().top - el.scrollTop
    const bounds = { top: rect.top - origin, bottom: rect.bottom - origin }
    offsets.set(row, bounds)

    return bounds
  }

  const isLastRowVisible = () => {
    const el = root.value
    const row = rowAt(renderedIds.value.length - 1)
    if (!el || !row) return false

    const bottom = boundsOf(el, row).bottom - el.scrollTop

    return (
      bottom > 0 &&
      bottom <= el.clientHeight + 1 &&
      !row.querySelector('[aria-busy="true"]')
    )
  }

  const capture = () => {
    const el = root.value
    if (!el?.clientHeight || !active.value) return

    const top = el.scrollTop
    const ids = renderedIds.value

    let index = firstVisibleRow(ids.length, top, i => {
      const row = rowAt(i)
      return row ? boundsOf(el, row).bottom : Infinity
    })

    firstId = ids[index]

    if (previousFirst) {
      const old = ids.indexOf(previousFirst)
      const oldRow = rowAt(old)
      const rect = oldRow && boundsOf(el, oldRow)

      if (rect && rect.bottom > top && rect.top < top + el.clientHeight) {
        index = old
      } else {
        previousFirst = undefined
      }
    }

    if (entry) index = ids.indexOf(entry)

    // 削除時は隣の投稿を基準にする。
    markers = [index, index + 1, index - 1].flatMap(i => {
      const id = ids[i]
      const row = id && contentAt(i)

      return id && row ? [{ id, top: boundsOf(el, row).top - top }] : []
    })

    baseline = el.scrollTop
    maxScrollTop = el.scrollHeight - el.clientHeight
  }

  const write = (el: HTMLElement, offset: number) => {
    el.scrollTop = offset
    baseline = el.scrollTop
  }

  const preservePosition = (by: 'message' | 'offset') => {
    following = false
    pendingFollow = false

    if (by === 'offset') {
      entry = undefined
      markers = []
      previousFirst = undefined
    }
  }

  const scrollToLatest = () => {
    entry = undefined
    following = true
    pendingFollow = false

    const el = root.value
    if (!el) return

    write(el, el.scrollHeight - el.clientHeight)
    capture()
    schedule()
  }

  const restore = () => {
    const el = root.value
    const list = viewport.value
    const ids = renderedIds.value
    if (!active.value || !el?.clientHeight || !list || !ids.length) return

    offsets.clear()

    if (initialized) {
      // DOM 更新が scroll イベントに先行しても、更新前の末尾からの移動を反映する。
      trackScroll(el)
    } else {
      initialized = true
      const target = props.entryMessageId
      entry = target && ids.includes(target) ? target : undefined
      following = !entry && !props.hasNewer

      if (entry) {
        const row = rowAt(ids.indexOf(entry))

        if (row) {
          write(
            el,
            el.scrollTop +
              row.getBoundingClientRect().top -
              el.getBoundingClientRect().top -
              el.clientHeight / 3
          )
        }
      }
    }

    if (entry && !ids.includes(entry)) entry = undefined

    if (following && motion.direction !== 'older') {
      write(el, el.scrollHeight - el.clientHeight)
    } else {
      if (following && el.scrollHeight - el.clientHeight !== maxScrollTop) {
        pendingFollow = true
      }

      const marker = markers.find(item => ids.includes(item.id))
      const row = marker && contentAt(ids.indexOf(marker.id))

      if (row && marker) {
        const delta = boundsOf(el, row).top - baseline - marker.top

        // 追加した履歴も次のスクロール操作ですぐに辿れるようにする。
        if (Math.abs(delta) > 0.5) write(el, el.scrollTop + delta)
      }
    }

    capture()
    schedule()
  }

  const finish = () => {
    const el = root.value
    if (!el || !active.value) return

    if (trackScroll(el)) {
      capture()
      schedule()
      return
    }

    motion.reset()

    if (pendingFollow) return scrollToLatest()

    schedule()
  }

  const trackScroll = (el: HTMLElement) => {
    if (el.scrollTop === baseline) return false

    // 表示領域の拡大でブラウザが末尾に合わせた移動量を、操作分と区別する。
    const limit = el.scrollHeight - el.clientHeight
    const delta = el.scrollTop - Math.min(baseline, limit)
    if (!delta) return false

    motion.move(delta, getScrollPosition(el))
    entry = undefined
    following =
      !props.hasNewer && maxScrollTop - el.scrollTop <= FOLLOW_THRESHOLD
    pendingFollow = false

    clearTimeout(timer)
    timer = setTimeout(finish, SCROLL_END_DELAY)

    return true
  }

  const onScroll = () => {
    const el = root.value
    if (!el?.clientHeight || !active.value) return

    if (trackScroll(el)) capture()
    schedule()
  }

  watch(renderedIds, (ids, previous) => {
    if (!ids.length) {
      clearTimeout(timer)
      motion.reset()

      preservePosition('offset')
      initialized = false
      firstId = undefined
      offsets.clear()

      return
    }

    const first = previous[0]
    if (first && ids.indexOf(first) > 0) previousFirst = first
  })

  watch(renderedIds, restore, { flush: 'post' })
  useResizeObserver([root, viewport], restore)
  onMounted(restore)

  onDeactivated(() => {
    active.value = false
    clearTimeout(timer)
    motion.reset()

    pendingFollow = false
  })

  onActivated(() => {
    if (active.value) return

    active.value = true
    baseline = root.value?.scrollTop ?? 0
    restore()
  })

  onScopeDispose(() => {
    clearTimeout(timer)
    motion.reset()
  })

  return {
    active,
    motion,
    onScroll,
    preservePosition,
    scrollToLatest,
    getFirstId: () => firstId,
    isLastRowVisible
  }
}
