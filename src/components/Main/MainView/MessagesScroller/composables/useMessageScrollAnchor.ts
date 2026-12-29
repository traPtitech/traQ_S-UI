import { type Ref, computed, shallowRef, watch } from 'vue'

import type { MessageId } from '/@/types/entity-ids'

export const FOLLOW_THRESHOLD = 50

type ScrollIntent =
  | { type: 'follow-latest'; deferred: boolean }
  | { type: 'jump'; id: MessageId }
  | { type: 'preserve-anchor' }

type ScrollTarget = { type: 'entry'; index: number } | { type: 'latest' }
type VisibleRange = { startIndex: number; endIndex: number }

export const useMessageScrollAnchor = (
  root: Ref<HTMLElement | null>,
  ids: () => readonly MessageId[],
  hasNewer: () => boolean,
  entryId?: MessageId
) => {
  const intent = shallowRef<ScrollIntent>()
  const entryIndex = computed(() => {
    const target = intent.value
    return target?.type === 'jump' ? ids().indexOf(target.id) : -1
  })

  let prepend: { id: MessageId; index: number; measured: boolean } | undefined

  watch(ids, (current, previous) => {
    if (!current.length) {
      intent.value = undefined
      prepend = undefined
      return
    }

    if (intent.value?.type === 'jump' && entryIndex.value < 0) {
      intent.value = { type: 'preserve-anchor' }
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

      intent.value = { type: 'preserve-anchor' }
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

  const followLatest = () => {
    intent.value = { type: 'follow-latest', deferred: false }
  }

  const onScroll = () => {
    const el = root.value
    if (!el?.clientHeight || intent.value?.type === 'jump') return

    const distance = el.scrollHeight - el.clientHeight - el.scrollTop
    if (distance > FOLLOW_THRESHOLD) {
      if (intent.value?.type === 'preserve-anchor') return
      intent.value = { type: 'preserve-anchor' }
    } else if (!hasNewer() && intent.value?.type === 'preserve-anchor') {
      followLatest()
    }
  }

  const nextTarget = (scrollingUp: boolean): ScrollTarget | undefined => {
    if (!intent.value) {
      if (entryId && ids().includes(entryId)) {
        intent.value = { type: 'jump', id: entryId }
        return { type: 'entry', index: entryIndex.value }
      }

      if (hasNewer()) {
        intent.value = { type: 'preserve-anchor' }
        return
      }

      followLatest()
    }

    if (intent.value?.type !== 'follow-latest') return

    // 遡り始めた操作を新着の追従で止めない。
    if (scrollingUp) {
      intent.value.deferred = true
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
      return intent.value?.type === 'follow-latest'
    },
    get followPending() {
      return intent.value?.type === 'follow-latest' && intent.value.deferred
    },
    get atEntry() {
      return entryIndex.value >= 0
    },
    get prependIndex() {
      return prepend?.index
    }
  }
}
