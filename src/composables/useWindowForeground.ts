import { computed } from 'vue'

import {
  createSharedComposable,
  useDocumentVisibility,
  useWindowFocus
} from '@vueuse/core'

export const useWindowForeground = createSharedComposable(() => {
  const visibility = useDocumentVisibility()
  const focused = useWindowFocus()

  return computed(() => focused.value && visibility.value === 'visible')
})
