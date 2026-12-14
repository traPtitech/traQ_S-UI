import { watch } from 'vue'
import type { Ref } from 'vue'

import {
  elementScroll,
  observeElementOffset,
  observeElementRect
} from '@tanstack/vue-virtual'

export const createScrollCorrectionHandlers = (
  isVisible: Readonly<Ref<boolean>>
) => {
  let correctionOffset: number | undefined
  let syncOffset: (() => void) | undefined

  const observeRect: typeof observeElementRect<HTMLElement> = (
    instance,
    callback
  ) => {
    const element = instance.scrollElement
    let wasCollapsed = false

    return observeElementRect(instance, rect => {
      if (instance.scrollElement !== element) return

      const restored = wasCollapsed && rect.height > 0
      wasCollapsed = rect.height === 0
      callback(rect)

      // 高さが戻ってもブラウザーが復元した位置の scroll イベントが来るとは限らない。
      if (restored) syncOffset?.()
    })
  }

  const observeOffset: typeof observeElementOffset<HTMLElement> = (
    instance,
    callback
  ) => {
    const element = instance.scrollElement
    if (!element) return

    correctionOffset = undefined
    let pendingOffsetSyncFrame: number | undefined

    const cancelPendingOffsetSync = () => {
      if (pendingOffsetSyncFrame === undefined) return

      cancelAnimationFrame(pendingOffsetSyncFrame)
      pendingOffsetSyncFrame = undefined
    }

    const syncCurrentOffset = () => {
      cancelPendingOffsetSync()
      if (!isVisible.value) return

      correctionOffset = undefined
      callback(element.scrollTop, false)
    }

    syncOffset = syncCurrentOffset

    const stopObserving = observeElementOffset(
      instance,
      (offset, isScrolling) => {
        if (!isVisible.value || instance.scrollRect?.height === 0) return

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
        if (!visible) return

        // v-show が反映されてからブラウザーが復元したスクロール位置を読み取る。
        pendingOffsetSyncFrame = requestAnimationFrame(syncCurrentOffset)

        onCleanup(cancelPendingOffsetSync)
      }
    )

    return () => {
      syncOffset = undefined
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

  return {
    observeElementRect: observeRect,
    observeElementOffset: observeOffset,
    scrollToFn: scrollTo
  }
}
