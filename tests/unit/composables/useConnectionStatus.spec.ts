import { effectScope, ref } from 'vue'

import { useConnectionStatus } from '/@/composables/useConnectionStatus'
import AutoReconnectWebSocket from '/@/lib/websocket/AutoReconnectWebSocket'

class Socket extends EventTarget {
  static readonly OPEN = 1
  static readonly CONNECTING = 0
  static latest: Socket
  readyState = Socket.CONNECTING

  constructor() {
    super()
    Socket.latest = this
  }

  open() {
    this.readyState = Socket.OPEN
    this.dispatchEvent(new Event('open'))
  }

  close(code = 1006) {
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('close'), { code }))
  }
}

describe('useConnectionStatus', () => {
  const setup = async () => {
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const ws = new AutoReconnectWebSocket('ws://example.com', undefined, {})
    const retrying = ref(false)
    const status = scope.run(() => useConnectionStatus(ws, retrying))
    if (!status) throw new Error('Expected a connection status')

    const connecting = ws.connect()
    Socket.latest.open()
    await connecting
    return { status, retrying, ws }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', Socket)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps the restart reason across failed reconnects', async () => {
    const { status } = await setup()
    Socket.latest.close(1012)
    expect(status.value).toBe('restarting')

    await vi.advanceTimersByTimeAsync(1000)
    Socket.latest.close()
    await vi.advanceTimersByTimeAsync(1300)
    expect(status.value).toBe('restarting')

    Socket.latest.open()
    expect(status.value).toBe('recovered')
    await vi.advanceTimersByTimeAsync(2000)
    expect(status.value).toBeUndefined()
  })

  it('holds a simulated restart until reconnection is enabled', async () => {
    const { status, ws } = await setup()
    const initial = Socket.latest

    ws.closeForDebug(1012)
    await vi.advanceTimersByTimeAsync(3000)
    expect(status.value).toBe('restarting')
    expect(Socket.latest).toBe(initial)

    ws.reconnectForDebug()
    await vi.advanceTimersByTimeAsync(1000)
    expect(Socket.latest).not.toBe(initial)
    Socket.latest.open()
    expect(status.value).toBe('recovered')
  })

  it('cancels pending reconnects and clears notices on logout', async () => {
    const { ws, status } = await setup()
    const previous = Socket.latest
    previous.close(1012)
    expect(status.value).toBe('restarting')

    ws.disconnect()
    await vi.advanceTimersByTimeAsync(30000)
    expect(Socket.latest).toBe(previous)
    expect(status.value).toBeUndefined()

    const connecting = ws.connect()
    Socket.latest.open()
    await connecting
    expect(Socket.latest).not.toBe(previous)
    expect(status.value).toBeUndefined()
  })

  it('ignores brief interruptions', async () => {
    const { status } = await setup()
    Socket.latest.close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(status.value).toBeUndefined()
    Socket.latest.open()
    expect(status.value).toBeUndefined()
  })

  it('waits for both HTTP and WebSocket recovery', async () => {
    const { status, retrying } = await setup()
    retrying.value = true
    await vi.advanceTimersByTimeAsync(3000)
    expect(status.value).toBe('reconnecting')

    Socket.latest.close()
    retrying.value = false
    await vi.advanceTimersByTimeAsync(27000)
    expect(status.value).toBe('unavailable')
  })

  it('prioritizes offline status', async () => {
    const { status } = await setup()
    Socket.latest.close(1012)
    window.dispatchEvent(new Event('offline'))
    expect(status.value).toBe('offline')
    window.dispatchEvent(new Event('online'))
    expect(status.value).toBe('restarting')
  })
})
