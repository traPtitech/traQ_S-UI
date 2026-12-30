import { type Ref, ref, watch } from 'vue'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'

const MAX_LAYOUT_WAIT_MS = 80
const PENDING = '[aria-busy="true"], [data-layout-pending]'

const hasVisiblePendingRow = (el: HTMLElement) => {
  const pendingRows = el.querySelectorAll(PENDING)
  if (!pendingRows.length) return false

  const bounds = el.getBoundingClientRect()

  for (const pending of pendingRows) {
    const row = pending.closest('[data-message-id]')
    if (!row) continue

    const rect = row.getBoundingClientRect()
    if (rect.bottom > bounds.top && rect.top < bounds.bottom) return true
  }

  return false
}

export const useInitialLayout = (
  root: Ref<HTMLElement | null>,
  ready: () => boolean,
  startAtLatest = false
) => {
  const revealed = ref(false)
  const reveal = () => {
    revealed.value = true
  }

  watch(
    () => !revealed.value && ready() && root.value,
    (el, _, onCleanup) => {
      if (!el) return

      // 末尾への位置合わせは DOM 更新直後に完了し、画面外の高さ変更にも追従する。
      if (startAtLatest && !hasVisiblePendingRow(el)) {
        reveal()
        return
      }

      const frame = createAnimationFrameController()
      let timeout: number | undefined
      let height: number | undefined
      let offset: number | undefined

      // 初回の実測とスクロール補正が別フレームに分かれることがある。
      const check = () => {
        // マウントの同期処理にかかった時間は表示待ちの予算に含めない。
        timeout ??= window.setTimeout(reveal, MAX_LAYOUT_WAIT_MS)

        if (
          height === el.scrollHeight &&
          offset === el.scrollTop &&
          el.querySelector('[data-message-id]') &&
          !(startAtLatest
            ? hasVisiblePendingRow(el)
            : el.querySelector(PENDING))
        ) {
          reveal()
          return
        }

        height = el.scrollHeight
        offset = el.scrollTop
        frame.request(check)
      }

      frame.request(check)
      onCleanup(() => {
        frame.cancel()
        window.clearTimeout(timeout)
      })
    },
    { immediate: true, flush: 'post' }
  )

  return { revealed, reveal }
}
