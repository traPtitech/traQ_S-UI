import type { Ref } from 'vue'
import {
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  watch
} from 'vue'

import type { MessageId } from '/@/types/entity-ids'

// Anchor: 表示位置の基準となる行と、表示領域の上端からメッセージ上端までの距離。
type Anchor = { row: HTMLElement; offset: number }

// ScrollIntent: スクロール位置の保持方針。
// follow-latest: 最新メッセージに追従する。
// jump: 指定したメッセージを表示領域の上から約1/3の位置に保つ。
// preserve-anchor: 読んでいるメッセージを画面内の同じ位置に保つ。
type ScrollIntent =
  | { type: 'follow-latest' }
  | { type: 'jump'; id: MessageId }
  | { type: 'preserve-anchor'; anchors: Anchor[] }

const FOLLOW_THRESHOLD = 50

export default function useMessageScrollAnchor(
  rootRef: Ref<HTMLElement | null>,
  viewportRef: Ref<HTMLElement | null>,
  props: {
    messageIds: MessageId[]
    entryMessageId?: MessageId
    isReachedLatest: boolean
    isReachedEnd: boolean
  },
  initialTop: number
) {
  let rows: HTMLElement[] = []
  let intent: ScrollIntent | undefined
  let scrollTop = initialTop
  let pendingTop = initialTop || undefined
  let observer: ResizeObserver | undefined

  const messageTop = (row: HTMLElement) =>
    (row.lastElementChild ?? row).getBoundingClientRect().top

  const capture = (root: HTMLElement): ScrollIntent => {
    if (
      props.isReachedLatest &&
      root.scrollHeight - root.clientHeight - root.scrollTop <= FOLLOW_THRESHOLD
    ) {
      return { type: 'follow-latest' }
    }

    const top = root.getBoundingClientRect().top
    let low = 0
    let high = rows.length
    while (low < high) {
      const mid = (low + high) >>> 1
      const row = rows[mid]
      if (row && row.getBoundingClientRect().bottom <= top) low = mid + 1
      else high = mid
    }

    const anchors = [rows[low], rows[low + 1], rows[low - 1]]
      .filter((row): row is HTMLElement => !!row)
      .map(row => ({ row, offset: messageTop(row) - top }))
    return { type: 'preserve-anchor', anchors }
  }

  const recordScroll = () => {
    const root = rootRef.value
    if (!observer || !root?.clientHeight || root.scrollTop === scrollTop) return

    scrollTop = root.scrollTop
    intent = capture(root)
  }

  const reconcile = () => {
    const root = rootRef.value
    if (!observer || !root?.clientHeight || !rows.length) return

    if (pendingTop !== undefined) {
      root.scrollTop = pendingTop
      pendingTop = undefined
      intent = capture(root)
    } else {
      const entry = props.entryMessageId
      intent ??=
        entry && props.messageIds.includes(entry)
          ? { type: 'jump', id: entry }
          : props.isReachedLatest
            ? { type: 'follow-latest' }
            : capture(root)

      if (intent.type === 'follow-latest') {
        if (props.isReachedLatest) root.scrollTop = root.scrollHeight
        else intent = capture(root)
      } else {
        const top = root.getBoundingClientRect().top
        if (intent.type === 'jump') {
          const row = rows[props.messageIds.indexOf(intent.id)]
          if (row)
            root.scrollTop += messageTop(row) - top - root.clientHeight / 3
          else intent = capture(root)
        } else {
          const anchor = intent.anchors.find(
            ({ row }) => row.parentElement === viewportRef.value
          )
          if (anchor)
            root.scrollTop += messageTop(anchor.row) - top - anchor.offset
          intent = capture(root)
        }
      }
    }

    scrollTop = root.scrollTop
  }

  const syncRows = () => {
    if (!observer) return

    const viewport = viewportRef.value
    const next = Array.from(
      viewport?.querySelectorAll<HTMLElement>(':scope > [data-row-id]') ?? []
    )
    const retained = new Set(next)
    for (const row of rows) {
      if (!retained.delete(row)) observer.unobserve(row)
    }

    if (!next.length) intent = undefined
    rows = next
    if (viewport) observer.observe(viewport)
    for (const row of retained) observer.observe(row)

    reconcile()
  }

  watch(
    [
      viewportRef,
      () => props.messageIds.slice(),
      () => props.entryMessageId,
      () => props.isReachedEnd
    ],
    ([viewport, , entry], [previous, , oldEntry]) => {
      if (previous && previous !== viewport) observer?.unobserve(previous)
      if (entry !== oldEntry) intent = undefined
      syncRows()
    },
    { flush: 'post' }
  )

  const connect = () => {
    if (observer || !rootRef.value) return
    observer = new ResizeObserver(reconcile)
    observer.observe(rootRef.value)
    syncRows()
  }

  const disconnect = () => {
    observer?.disconnect()
    observer = undefined
    rows = []
  }

  onMounted(connect)
  onActivated(connect)
  onDeactivated(disconnect)
  onBeforeUnmount(disconnect)

  return {
    recordScroll,
    get scrollTop() {
      return scrollTop
    },
    restore(top: number) {
      pendingTop = top
      reconcile()
    }
  }
}
