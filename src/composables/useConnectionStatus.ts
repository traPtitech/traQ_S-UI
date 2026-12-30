import { computed, onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useOnline } from '@vueuse/core'

import type AutoReconnectWebSocket from '/@/lib/websocket/AutoReconnectWebSocket'
import type { ConnectionStatus } from '/@/types/connection'

const SERVICE_RESTART = 1012

export const useConnectionStatus = (
  ws: AutoReconnectWebSocket,
  retrying: Readonly<Ref<boolean>>
) => {
  const online = useOnline()
  const disconnected = ref(false)
  const notice = ref<Exclude<ConnectionStatus, 'offline'>>()

  const onDisconnect = (event: CustomEvent<number | undefined>) => {
    disconnected.value = true

    if (event.detail === SERVICE_RESTART && notice.value !== 'unavailable') {
      notice.value = 'restarting'
    }
  }

  const onReconnect = () => {
    disconnected.value = false
  }

  const onReset = () => {
    notice.value = undefined
    disconnected.value = false
  }

  ws.addEventListener('reset', onReset)
  ws.addEventListener('disconnect', onDisconnect)
  ws.addEventListener('reconnect', onReconnect)

  onScopeDispose(() => {
    ws.removeEventListener('reset', onReset)
    ws.removeEventListener('disconnect', onDisconnect)
    ws.removeEventListener('reconnect', onReconnect)
  })

  watch(online, connected => {
    if (connected) ws.ping()
  })

  const interrupted = computed(() => disconnected.value || retrying.value)

  watch(
    interrupted,
    (active, _, onCleanup) => {
      if (!active) {
        if (!notice.value) return

        notice.value = 'recovered'
        const timeout = setTimeout(() => {
          notice.value = undefined
        }, 2000)

        onCleanup(() => clearTimeout(timeout))
        return
      }

      notice.value = undefined

      const short = setTimeout(() => {
        notice.value ??= 'reconnecting'
      }, 3000)

      const long = setTimeout(() => {
        notice.value = 'unavailable'
      }, 30000)

      onCleanup(() => {
        clearTimeout(short)
        clearTimeout(long)
      })
    },
    { flush: 'sync', immediate: true }
  )

  return computed(() => (online.value ? notice.value : 'offline'))
}
