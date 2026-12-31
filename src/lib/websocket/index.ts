import { WEBSOCKET_ENDPOINT } from '/@/lib/apis'

import AutoReconnectWebSocket from './AutoReconnectWebSocket'
import { createWebSocketListener } from './WebSocketListener'

const absoluteWebsocketEndpoint = new URL(WEBSOCKET_ENDPOINT, document.baseURI)
absoluteWebsocketEndpoint.protocol =
  window.location.protocol === 'https:' ? 'wss' : 'ws'

export const ws = new AutoReconnectWebSocket(
  absoluteWebsocketEndpoint.href,
  undefined,
  {
    maxReconnectionDelay: 3000,
    minReconnectionDelay: 1000
  }
)

if (import.meta.env.MODE === 'development') {
  Object.assign(window, {
    closeWs: (code?: number) => ws.closeForDebug(code),
    reconnectWs: () => ws.reconnectForDebug()
  })
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') ws.ping()
})

export const wsListener = createWebSocketListener(ws)

export const setupWebSocket = async () => {
  await ws.connect()
}

export * from './send'
