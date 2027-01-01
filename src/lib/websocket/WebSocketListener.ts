import type { Emitter } from 'mitt'
import mitt from 'mitt'

import { measureStartup } from '/@/lib/startup'

import type AutoReconnectWebSocket from './AutoReconnectWebSocket'
import type { WebSocketEvent } from './events'

type WebSocketListenerEventMap = {
  [Type in keyof WebSocketEvent]: WebSocketEvent[Type]
} & {
  open: void
  ready: void
  reset: void
  reconnect: void
}

type WebSocketListener = Omit<Emitter<WebSocketListenerEventMap>, 'emit'> & {
  readonly waitingForPing: boolean
}

export const createWebSocketListener = (
  ws: AutoReconnectWebSocket
): WebSocketListener => {
  const listener = mitt<WebSocketListenerEventMap>()

  let waitingForPing = false

  ws.addEventListener('open', () => {
    // 同じ接続で先に送った viewstate 等がサーバーで処理されてから同期する。
    waitingForPing = true
    ws.ping()
    listener.emit('open')
  })

  ws.addEventListener('reset', () => {
    waitingForPing = false
    listener.emit('reset')
  })

  ws.addEventListener('message', event => {
    try {
      const wsEvent: {
        type: keyof WebSocketEvent | 'PING'
        body: WebSocketEvent[keyof WebSocketEvent]
      } = JSON.parse(event.detail as string)

      if (wsEvent.type === 'PING') {
        if (waitingForPing) {
          waitingForPing = false
          measureStartup('websocket-ready')
          listener.emit('ready')
        }

        return
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      listener.emit(wsEvent.type as any, wsEvent.body)
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[WebSocket] Failed to parse: ', e)
    }
  })
  ws.addEventListener('reconnect', () => {
    listener.emit('reconnect')
  })

  return {
    ...listener,
    get waitingForPing() {
      return waitingForPing
    }
  }
}
