import { watch } from 'vue'

import { measureStartup } from '/@/lib/startup'
import { ws } from '/@/lib/websocket'
import { useMeStore } from '/@/store/domain/me'

export const useWebSocketConnection = () => {
  const { authenticatedUserId } = useMeStore()

  watch(
    authenticatedUserId,
    (userId, _, onCleanup) => {
      if (!userId) return

      measureStartup('authenticated')
      onCleanup(() => ws.disconnect())

      // eslint-disable-next-line no-console
      void ws.connect().catch(console.error)
    },
    { immediate: true, flush: 'sync' }
  )
}
