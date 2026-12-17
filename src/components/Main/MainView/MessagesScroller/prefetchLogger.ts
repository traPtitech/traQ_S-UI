import type { createScrollMotion, getPrefetchPlan } from './messageScroll'

declare global {
  interface Window {
    debugMessageScroll?: boolean
  }
}

export const createPrefetchLogger = () => {
  let lastLogTime = -Infinity
  let lastBusy = false
  let atTop = false

  return (
    plan: ReturnType<typeof getPrefetchPlan>,
    motion: ReturnType<typeof createScrollMotion>,
    el: HTMLElement,
    deferred: number,
    busy: boolean
  ) => {
    const now = performance.now()
    const load = busy ? undefined : plan.load
    const reachedTop = el.scrollTop <= 0 && !atTop
    atTop = el.scrollTop <= 0

    // 取得開始と上端到達の前後は間引かずに残す。
    if (!load && !reachedTop && busy === lastBusy && now - lastLogTime < 100) {
      return
    }

    lastLogTime = now
    lastBusy = busy
    const coverage = plan.averageRowHeight * plan.fetchLimit
    const margin = (px: number) =>
      `${Math.round(px)}px (${(px / el.clientHeight).toFixed(2)}x)`

    // eslint-disable-next-line no-console
    console.info(
      `[MessageScroller] ${load ? `load ${load} × ${plan.fetchLimit}` : 'scroll'} | older ${margin(plan.olderMargin)} | newer ${margin(plan.newerMargin)}`,
      {
        timeMs: Math.round(now),
        load,
        busy,
        direction: motion.direction,
        speedPxPerSec: Math.round(motion.speed * 1000),
        averageRowHeightPx: Math.round(plan.averageRowHeight),
        fetchLimit: load ? plan.fetchLimit : undefined,
        estimatedFetchCoveragePx: load ? Math.round(coverage) : undefined,
        estimatedFetchCoverageMs:
          load && motion.speed > 0
            ? Math.round(coverage / motion.speed)
            : undefined,
        viewportPx: el.clientHeight,
        olderMarginPx: Math.round(plan.olderMargin),
        newerMarginPx: Math.round(plan.newerMargin),
        olderRemainingPx: Math.round(el.scrollTop + deferred),
        newerRemainingPx: Math.round(
          el.scrollHeight - el.clientHeight - el.scrollTop
        ),
        scrollTopPx: Math.round(el.scrollTop),
        deferredPx: Math.round(deferred)
      }
    )
  }
}
