import { type InjectionKey, type Ref, shallowRef } from 'vue'

import { DEFAULT_PAGE_SIZE } from '/@/lib/timeline/timeline'

export const messageScrollingKey: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol('messageScrolling')

export type PageDirection = 'older' | 'newer'
export type WaitForScroll = (signal: AbortSignal) => Promise<void> | undefined

interface ScrollPosition {
  older: number
  newer: number
  height: number
}

export const getScrollPosition = (el: HTMLElement): ScrollPosition => ({
  older: el.scrollTop,
  newer: el.scrollHeight - el.clientHeight - el.scrollTop,
  height: el.clientHeight
})

export const getPrefetchPlan = (
  { older, newer, height }: ScrollPosition,
  direction: PageDirection | undefined,
  averageRowHeight: number
) => {
  // 進行方向の通信は先に始め、反映時のマウントはおよそ1画面分に抑える。
  const olderMargin = direction === 'older' ? height * 2 : height
  const newerMargin = direction === 'newer' ? height * 2 : height
  const nearOlder = older <= olderMargin && direction !== 'newer'
  const nearNewer = newer <= newerMargin && direction !== 'older'

  let load: PageDirection | undefined

  if (nearNewer) {
    load = 'newer'
  } else if (nearOlder) {
    load = 'older'
  }

  const fetchLimit = Math.min(
    DEFAULT_PAGE_SIZE,
    Math.max(10, Math.ceil(height / averageRowHeight))
  )

  return { olderMargin, newerMargin, load, fetchLimit, averageRowHeight }
}

// 履歴の追加・破棄に伴う scrollTop の補正でスクロールが途切れるため、
// 端に着くか操作が終わるまで反映を待つ。
export const createScrollMotion = () => {
  const direction = shallowRef<PageDirection>()
  let pending: { edge: PageDirection; resume: () => void } | undefined

  const move = (delta: number, position: ScrollPosition) => {
    direction.value = delta < 0 ? 'older' : 'newer'

    if (pending && position[pending.edge] <= 1) pending.resume()
  }

  const reset = () => {
    direction.value = undefined
    pending?.resume()
  }

  const waitForScroll = (
    edge: PageDirection,
    position: ScrollPosition,
    signal: AbortSignal
  ) => {
    if (!direction.value || position[edge] <= 1 || signal.aborted) return

    return new Promise<void>(resolve => {
      const resume = () => {
        signal.removeEventListener('abort', resume)
        pending = undefined
        resolve()
      }

      pending = { edge, resume }
      signal.addEventListener('abort', resume)
    })
  }

  return {
    move,
    reset,
    waitForScroll,

    get direction() {
      return direction.value
    }
  }
}
