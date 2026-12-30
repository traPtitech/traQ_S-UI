import { onScopeDispose } from 'vue'
import type { Ref } from 'vue'

import { type Effect, confetti } from 'party-js'

import { buildFilePath } from '/@/lib/apis'
import { useStampsStore } from '/@/store/entities/stamps'
import type { StampId } from '/@/types/entity-ids'

export const useDanmakuSparkle = (
  container: Readonly<Ref<HTMLElement | null>>
) => {
  const { stampsMap } = useStampsStore()
  const effects = new Set<Effect>()

  onScopeDispose(() => {
    for (const effect of effects) {
      effect.stop()
    }
  })

  const sparkle = (stampId: StampId) => {
    const fileId = stampsMap.value.get(stampId)?.fileId
    if (!fileId) return

    const image = new Image()
    image.addEventListener('load', () => {
      if (!container.value) return

      const { left, top, width, height } =
        container.value.getBoundingClientRect()
      const origin = {
        x: window.scrollX + left + Math.random() * width,
        y: window.scrollY + top + Math.random() * height
      }

      const effect = confetti(origin, {
        count: 100,
        size: 48,
        shapes: { type: 'image', image }
      })

      effects.add(effect)
      void effect.finished.then(() => effects.delete(effect))
    })
    image.src = buildFilePath(fileId)
  }

  return { sparkle }
}
