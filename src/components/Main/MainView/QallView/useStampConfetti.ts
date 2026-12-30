import type { Ref } from 'vue'

import { buildFilePath } from '/@/lib/apis'
import { useStampsStore } from '/@/store/entities/stamps'
import type { StampId } from '/@/types/entity-ids'

import { playStampConfetti } from './stampConfetti'

type ElementRef = Readonly<Ref<HTMLElement | null>>

export const useStampConfetti = (container: ElementRef, layer: ElementRef) => {
  const { stampsMap } = useStampsStore()

  const showStampConfetti = (stampId: StampId) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const fileId = stampsMap.value.get(stampId)?.fileId
    if (!fileId) return

    const image = new Image()
    image.addEventListener('load', () => {
      if (!container.value || !layer.value) return

      playStampConfetti(
        layer.value,
        container.value.getBoundingClientRect(),
        image
      )
    })

    image.src = buildFilePath(fileId)
  }

  return { showStampConfetti }
}
