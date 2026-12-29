import { DEFAULT_PAGE_SIZE } from '/@/lib/timeline/timeline'
import type { MessageId } from '/@/types/entity-ids'

const PREFETCH_LEAD_MS = 400
const MAX_PREFETCH_SCREENS = 6
const PAGE_DURATION_MS = 500
const PAGE_SIZE_STEP = 10
const SAMPLE_WEIGHT = 0.4
const ROW_BATCH_SIZE = 3

interface ScrollMotion {
  readonly direction: 'up' | 'down' | undefined
  readonly speed: number
}

interface MessageRange {
  startIndex: number
  endIndex: number
}

// スクロール中の DOM の入れ替え頻度を抑えるため、前後の余白をまとめて補充する。
export const getRenderRange = (
  { startIndex, endIndex }: MessageRange,
  overscan: number,
  count: number
) => {
  const first = Math.floor((startIndex - overscan) / ROW_BATCH_SIZE)
  const last = Math.ceil((endIndex + overscan + 1) / ROW_BATCH_SIZE)

  return {
    startIndex: Math.max(0, first * ROW_BATCH_SIZE),
    endIndex: Math.min(count, last * ROW_BATCH_SIZE) - 1
  }
}

export const getPreparationIds = (
  ids: readonly MessageId[],
  range: MessageRange,
  overscan: number,
  direction: ScrollMotion['direction']
) => {
  // DOM の外側にもう1画面分だけ準備し、方向未確定時は両端の近い順に進める。
  const count = Math.min(12, range.endIndex - range.startIndex + 1)
  const rendered = getRenderRange(range, overscan, ids.length)
  const first = rendered.startIndex
  const last = rendered.endIndex + 1

  const older = ids.slice(Math.max(0, first - count), first).reverse()
  const newer = ids.slice(last, last + count)

  if (direction === 'up') return older
  if (direction === 'down') return newer

  const nearest: MessageId[] = []

  for (let i = 0; i < count; i++) {
    const before = older[i]
    const after = newer[i]
    if (before) nearest.push(before)
    if (after) nearest.push(after)
  }

  return nearest.slice(0, count)
}

export const createScrollMotion = () => {
  let direction: ScrollMotion['direction']
  let speed: number | undefined
  let lastTime = 0

  const reset = () => {
    direction = undefined
    speed = undefined
  }

  const move = (delta: number, time: number) => {
    const next = delta < 0 ? 'up' : 'down'
    const elapsed = time - lastTime

    // 最初に測れた速度を初期値にして、遡り始めの取得件数を過小評価しない。
    if (next !== direction) {
      speed = undefined
    } else if (elapsed > 0) {
      const current = Math.abs(delta) / elapsed
      speed =
        speed === undefined
          ? current
          : speed + SAMPLE_WEIGHT * (current - speed)
    }

    direction = next
    lastTime = time
  }

  return {
    move,
    reset,
    get direction() {
      return direction
    },
    get speed() {
      return speed ?? 0
    }
  }
}

interface PrefetchContext {
  height: number
  older: number
  newer: number
  averageRowHeight: number
  maxPageSize: number
}

export const getPrefetchPlan = (
  { direction, speed }: ScrollMotion,
  { height, older, newer, averageRowHeight, maxPageSize }: PrefetchContext
) => {
  const predicted = height / 2 + speed * PREFETCH_LEAD_MS
  const margin = Math.min(
    height * MAX_PREFETCH_SCREENS,
    Math.max(height, predicted)
  )

  const olderMargin = direction === 'up' ? margin : height
  const newerMargin = direction === 'down' ? margin : height
  const nearOlder = older <= olderMargin
  const nearNewer = newer <= newerMargin

  let load: 'older' | 'newer' | undefined
  if (nearOlder && (!nearNewer || direction === 'up')) load = 'older'
  else if (nearNewer) load = 'newer'

  const ahead = direction === 'up' ? 'older' : 'newer'
  const rows = (speed * PAGE_DURATION_MS) / averageRowHeight
  const pageSize = Math.ceil(rows / PAGE_SIZE_STEP) * PAGE_SIZE_STEP
  const fetchLimit =
    load === ahead
      ? Math.min(maxPageSize, Math.max(DEFAULT_PAGE_SIZE, pageSize))
      : DEFAULT_PAGE_SIZE

  return { olderMargin, newerMargin, load, fetchLimit, averageRowHeight }
}
