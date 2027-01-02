import type { ShallowRef } from 'vue'
import { ref, watch } from 'vue'

import { useThrottleFn } from '@vueuse/core'

const useScrollPosition = (targetRef: ShallowRef<HTMLElement | null>) => {
  const scrollTop = ref(0)

  watch(targetRef, r => {
    if (r) {
      scrollTop.value = r.scrollTop
    }
  })

  const onScroll = useThrottleFn(() => {
    if (targetRef.value) {
      scrollTop.value = targetRef.value.scrollTop
    }
  }, 16)

  return { scrollTop, onScroll }
}

export default useScrollPosition
