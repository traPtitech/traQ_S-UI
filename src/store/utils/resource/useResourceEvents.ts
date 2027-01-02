import { onScopeDispose } from 'vue'

import { wsListener } from '/@/lib/websocket'
import type { WebSocketEvent } from '/@/lib/websocket/events'

export type ResourceEventOptions = {
  syncOnReady?: boolean
  refreshOn?: (keyof WebSocketEvent)[]
}

type ResourceEventHandlers = {
  onReady: () => void
  onChange: () => void
  onReset: () => void
}

/**
 * ストアのスコープに合わせて WebSocket の同期イベントを購読
 *
 * `syncOnReady` を無効にしてもセッションのリセットと `refreshOn` の購読は有効
 */
export const useResourceEvents = (
  { syncOnReady = true, refreshOn = [] }: ResourceEventOptions,
  { onReady, onChange, onReset }: ResourceEventHandlers
) => {
  if (syncOnReady) wsListener.on('ready', onReady)
  wsListener.on('reset', onReset)

  for (const event of refreshOn) wsListener.on(event, onChange)

  onScopeDispose(() => {
    if (syncOnReady) wsListener.off('ready', onReady)
    wsListener.off('reset', onReset)

    for (const event of refreshOn) wsListener.off(event, onChange)
  })
}
