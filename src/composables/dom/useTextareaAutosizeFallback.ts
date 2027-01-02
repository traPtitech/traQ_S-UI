import { type Ref, onBeforeUnmount, watch } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'

const resizeTextarea = (textarea: HTMLTextAreaElement) => {
  // 計測のために高さを縮めると、祖先のスクロール位置が一時的な上限まで戻される。
  const positions: { element: HTMLElement; scrollTop: number }[] = []

  for (
    let element = textarea.parentElement;
    element;
    element = element.parentElement
  ) {
    const { scrollTop } = element
    if (scrollTop !== 0) positions.push({ element, scrollTop })
  }

  // 計測中に縦スクロールバーが出ると、その幅の分だけ折り返しが増える。
  const { overflowY } = textarea.style
  textarea.style.overflowY = 'hidden'
  textarea.style.height = '1px'
  textarea.style.height = `${textarea.scrollHeight}px`
  textarea.style.overflowY = overflowY

  for (const { element, scrollTop } of positions) {
    element.scrollTop = scrollTop
  }
}

const useTextareaAutosizeFallback = (
  textarea: Ref<HTMLTextAreaElement | null>,
  value: Ref<string>
) => {
  if (globalThis.CSS?.supports?.('field-sizing', 'content')) return

  const resize = () => {
    if (textarea.value) resizeTextarea(textarea.value)
  }

  watch([textarea, value], resize, { flush: 'post' })

  const frame = createAnimationFrameController()
  let lastWidth: number | undefined

  useResizeObserver(textarea, ([entry]) => {
    if (!entry || entry.contentRect.width === lastWidth) return

    lastWidth = entry.contentRect.width
    frame.request(resize)
  })

  onBeforeUnmount(frame.cancel)
}

export default useTextareaAutosizeFallback
