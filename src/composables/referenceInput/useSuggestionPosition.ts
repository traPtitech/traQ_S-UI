import { ref } from 'vue'

import type { Editor } from '@traq-flavored-markdown/editor-vue'
import { useEventListener } from '@vueuse/core'

import { isIOS } from '/@/lib/dom/browser'
import {
  type SuggestionTarget,
  isStampSuggestion
} from '/@/lib/referenceInput/suggestion'
import type { Reference } from '/@/lib/references'

type Options = {
  editor: () => Editor<Reference> | undefined
  target: () => SuggestionTarget | undefined
  shown: () => boolean
}

const CARET_GAP = 8

export const useSuggestionPosition = (options: Options) => {
  const iOSFlag = isIOS()
  const position = ref({ top: 0, left: 0 })

  const updatePosition = (keepHorizontal = false) => {
    const editor = options.editor()
    const current = options.target()
    if (!editor || !editor.element || !options.shown() || !current) return

    const stamp = isStampSuggestion(current)
    const start = editor.coordsAt(current.from)
    const top = current.mode === 'search' ? start.bottom : start.top

    position.value = {
      top:
        (stamp
          ? Math.min(top, editor.coordsAt(current.to).top) - CARET_GAP
          : top) + (iOSFlag ? (window.visualViewport?.offsetTop ?? 0) : 0),
      left: keepHorizontal ? position.value.left : start.left
    }
  }

  const reposition = () => updatePosition()
  useEventListener(document, 'scroll', reposition, {
    capture: true,
    passive: true
  })
  useEventListener(window, 'resize', reposition, { passive: true })
  useEventListener(window.visualViewport, ['resize', 'scroll'], reposition, {
    passive: true
  })

  return { position, updatePosition }
}
