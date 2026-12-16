import { type Ref, shallowRef, watch } from 'vue'

import {
  type VirtualizerOptions,
  elementScroll,
  observeElementOffset
} from '@tanstack/vue-virtual'

type Options = VirtualizerOptions<HTMLElement, HTMLElement>

export const useMessageScrollCorrection = (
  active: Ref<boolean>,
  isPinned: () => boolean,
  onMovement: () => void
) => {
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
      if (baseline !== offset) onMovement()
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
    })

  const scrollToFn: Options['scrollToFn'] = (offset, options, instance) => {
    const el = instance.scrollElement
    if (!el) return

    const correction = !isPinned() && options.behavior === undefined
    const movement = correction ? el.scrollTop - baseline : 0
    const target = offset + (options.adjustments ?? 0)

    // Chromium は scrollTop への書き込みで慣性スクロールを中断する。
    // 遡っている間は表示する行と計測用の座標だけをずらす。
    if (
      correction &&
      instance.isScrolling &&
      (instance.scrollDirection === 'backward' || deferred.value !== 0) &&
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

  return { deferred, observeOffset, scrollToFn }
}
