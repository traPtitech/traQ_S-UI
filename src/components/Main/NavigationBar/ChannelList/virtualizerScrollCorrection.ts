import { watch } from 'vue'
import type { Ref } from 'vue'

import { elementScroll, observeElementOffset } from '@tanstack/vue-virtual'

export const createScrollCorrectionHandlers = (
  isVisible: Readonly<Ref<boolean>>
) => {
  let correctionOffset: number | undefined

  const observeOffset: typeof observeElementOffset<HTMLElement> = (
    instance,
    callback
  ) => {
    correctionOffset = undefined
    let pendingOffsetSyncFrame: number | undefined

    const cancelPendingOffsetSync = () => {
      if (pendingOffsetSyncFrame === undefined) return

      cancelAnimationFrame(pendingOffsetSyncFrame)
      pendingOffsetSyncFrame = undefined
    }

    const stopObserving = observeElementOffset(
      instance,
      (offset, isScrolling) => {
        if (!isVisible.value) return

        const isCorrection = offset === correctionOffset
        correctionOffset = undefined

        if (isScrolling && !isCorrection) cancelPendingOffsetSync()

        // 補正による scroll をユーザーの操作として扱うと後続の高さ変更の補正が抜け落ちることがある。
        callback(offset, isScrolling && (!isCorrection || instance.isScrolling))
      }
    )

    const stopWatchingVisibility = watch(
      isVisible,
      (visible, _previous, onCleanup) => {
        const element = instance.scrollElement
        if (!visible || !element) return

        // v-show が反映されてからブラウザーが復元したスクロール位置を読み取る。
        pendingOffsetSyncFrame = requestAnimationFrame(() => {
          pendingOffsetSyncFrame = undefined
          correctionOffset = undefined
          callback(element.scrollTop, false)
        })

        onCleanup(cancelPendingOffsetSync)
      }
    )

    return () => {
      stopWatchingVisibility()
      stopObserving?.()
    }
  }

  const scrollTo: typeof elementScroll<HTMLElement> = (
    offset,
    options,
    instance
  ) => {
    elementScroll(offset, options, instance)

    // ブラウザーが座標を丸める場合があるので書き込み後の値で照合する。
    correctionOffset =
      options.adjustments !== undefined
        ? instance.scrollElement?.scrollTop
        : undefined
  }

  return { observeElementOffset: observeOffset, scrollToFn: scrollTo }
}
