import { computed } from 'vue'
import { useRoute } from 'vue-router'

import { getFileQueryId } from '/@/router'

export const useFileQuery = () => {
  const route = useRoute()
  return computed(() => getFileQueryId(route.query))
}
