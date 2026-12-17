import { type Ref, ref, watch } from 'vue'

import type { MessageId } from '/@/types/entity-ids'

const FOLLOW_THRESHOLD = 50

type ScrollTarget = { type: 'entry'; index: number } | { type: 'latest' }
type VisibleRange = { startIndex: number; endIndex: number }

export const useMessageScrollAnchor = (
  root: Ref<HTMLElement | null>,
  ids: () => readonly MessageId[],
  hasNewer: () => boolean,
  entryId?: MessageId
) => {
  let initialEntry = entryId
  let following: 'off' | 'latest' | 'deferred' = entryId ? 'off' : 'latest'
  const entryIndex = ref(-1)
  let prepend: { id: MessageId; index: number; measured: boolean } | undefined

  watch(ids, (current, previous) => {
    if (entryId && entryIndex.value >= 0) {
      entryIndex.value = current.indexOf(entryId)
    }

    const first = previous[0]
    const index = first ? current.indexOf(first) : -1
    if (first && index > 0) {
      prepend = { id: first, index, measured: false }
      return
    }

    if (!prepend) return

    const next = current.indexOf(prepend.id)
    if (next < 0) prepend = undefined
    else prepend.index = next
  })

  const onMovement = (range: VisibleRange | null, previousOffset: number) => {
    if (entryIndex.value >= 0) {
      // リストが縮み、ブラウザが位置を末尾に収めた場合は操作と区別する。
      const el = root.value
      if (el && previousOffset > el.scrollHeight - el.clientHeight) return

      entryIndex.value = -1
    }

    // 初回計測後も画像などで追加行が伸びるため、旧先頭が見えている間は位置を保つ。
    if (!prepend?.measured || !range) return

    if (prepend.index < range.startIndex || prepend.index > range.endIndex) {
      prepend = undefined
    }
  }

  const onMeasure = (index: number) => {
    if (prepend && index < prepend.index) prepend.measured = true
  }

  const shouldAdjust = (index: number, aboveViewport: boolean) => {
    // 画面内の行もジャンプ先より前なら遅延描画によるずれを補正する。
    if (entryIndex.value >= 0) return index < entryIndex.value
    if (aboveViewport || !prepend) return aboveViewport

    // 過去ログ追加時に旧先頭の日付区切りが消える分も含める。
    return (
      index < prepend.index || (!prepend.measured && index === prepend.index)
    )
  }

  const onScroll = () => {
    const el = root.value
    if (!el?.clientHeight) return

    const distance = el.scrollHeight - el.clientHeight - el.scrollTop
    if (distance > FOLLOW_THRESHOLD) following = 'off'
    else if (!hasNewer() && following === 'off') following = 'latest'
  }

  const followLatest = () => {
    entryIndex.value = -1
    following = 'latest'
  }

  const nextTarget = (scrollingUp: boolean): ScrollTarget | undefined => {
    if (initialEntry) {
      const index = ids().indexOf(initialEntry)
      initialEntry = undefined

      if (index >= 0) {
        entryIndex.value = index
        return { type: 'entry', index }
      }
    }

    if (following === 'off') return

    // 末尾付近でも遡り始めた操作を新着の追従で止めない。
    if (scrollingUp) {
      following = 'deferred'
      return
    }

    return { type: 'latest' }
  }

  return {
    onScroll,
    onMovement,
    onMeasure,
    shouldAdjust,
    followLatest,
    nextTarget,
    get isFollowing() {
      return following !== 'off'
    },
    get followPending() {
      return following === 'deferred'
    },
    get atEntry() {
      return entryIndex.value >= 0
    },
    get prependIndex() {
      return prepend?.index
    }
  }
}
