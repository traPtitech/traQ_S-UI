import { type Ref, shallowRef, watch } from 'vue'

import {
  type Virtualizer,
  type VirtualizerOptions,
  elementScroll,
  observeElementOffset
} from '@tanstack/vue-virtual'

type Options = VirtualizerOptions<HTMLElement, HTMLElement>

export const useMessageScrollCorrection = (
  active: Ref<boolean>,
  onMovement: (
    range: Virtualizer<HTMLElement, HTMLElement>['range'],
    previousOffset: number
  ) => void,
  onScrollEnd: () => void
) => {
  let direction: 'up' | 'down' | undefined
  const motion = {
    get direction() {
      return direction
    },
    reset() {
      direction = undefined
    }
  }
  const deferred = shallowRef(0)
  const pendingWrite = shallowRef<() => void>()
  let baseline = 0

  // リストの高さが DOM に反映されてから書き込む。
  watch(
    pendingWrite,
    write => {
      if (active.value) write?.()
    },
    { flush: 'post' }
  )

  const observeOffset: Options['observeElementOffset'] = (instance, notify) =>
    observeElementOffset(instance, (offset, scrolling) => {
      // 補正による書き込みは baseline に反映済みなので操作分だけが残る。
      const previousOffset = baseline
      const moved = active.value && baseline !== offset

      // 前の操作の終了判定が次の scroll より先に走った場合は、移動量を次のイベントに残す。
      if (moved && !scrolling) return
      if (moved) direction = offset < baseline ? 'up' : 'down'

      baseline = offset
      const position = offset + deferred.value

      // 操作の終了時か、実際の上端と仮想リストの上端のどちらかに達した時点で座標を揃える。
      if (deferred.value && (!scrolling || offset <= 0 || position <= 0)) {
        deferred.value = 0
        pendingWrite.value = () => {
          elementScroll(position, {}, instance)
          baseline = instance.scrollElement?.scrollTop ?? 0
        }
      }

      notify(offset < 0 ? offset : Math.max(0, position), scrolling)

      if (moved) onMovement(instance.range, previousOffset)

      if (!scrolling) {
        motion.reset()
        onScrollEnd()
      }
    })

  const scrollToFn: Options['scrollToFn'] = (offset, options, instance) => {
    const el = instance.scrollElement
    if (!el) return

    const correction = options.behavior === undefined
    if (!correction) motion.reset()

    const movement = correction ? el.scrollTop - baseline : 0
    const target = offset + (options.adjustments ?? 0)

    // Chromium は scrollTop への書き込みで慣性スクロールを中断する。
    // 遡っている間は表示する行と計測用の座標だけをずらす。
    if (
      correction &&
      instance.isScrolling &&
      (motion.direction === 'up' || deferred.value !== 0) &&
      el.scrollTop > 0 &&
      target + movement > 0
    ) {
      deferred.value = target - baseline
      pendingWrite.value = undefined

      return
    }

    deferred.value = 0
    pendingWrite.value = () => {
      elementScroll(offset + movement, options, instance)
      baseline = el.scrollTop - movement
    }
  }

  return { motion, deferred, observeOffset, scrollToFn }
}
