import { type Ref, ref, watch } from 'vue'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'

const MAX_LAYOUT_WAIT_MS = 80

export const useInitialLayout = (
  root: Ref<HTMLElement | null>,
  ready: () => boolean
) => {
  const revealed = ref(false)
  const reveal = () => {
    revealed.value = true
  }

  watch(
    () => !revealed.value && ready() && root.value,
    (el, _, onCleanup) => {
      if (!el) return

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
          !el.querySelector('[aria-busy="true"], [data-layout-pending]')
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
