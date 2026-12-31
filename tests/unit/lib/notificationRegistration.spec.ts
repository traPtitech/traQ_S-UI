import { createNotificationRegistration } from '/@/lib/notification/registration'

describe('notification registration', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Notification', { permission: 'granted' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('設定画面からの許可後に端末を登録する', async () => {
    const notifications = {
      permission: 'default',
      requestPermission: async () => (notifications.permission = 'granted')
    }
    vi.stubGlobal('Notification', notifications)
    const register = vi.fn()
    const registration = createNotificationRegistration({
      register,
      unsubscribe: vi.fn()
    })

    await registration.start()
    expect(register).not.toHaveBeenCalled()

    await registration.requestPermission()
    await vi.advanceTimersByTimeAsync(0)
    expect(register).toHaveBeenCalledOnce()
    expect(registration.registrationState.value).toBe('registered')
  })

  it('取得が遅くても復帰時に重複登録せず、完了を待つ', async () => {
    const request = Promise.withResolvers<void>()
    const register = vi.fn(() => request.promise)
    const registration = createNotificationRegistration({
      register,
      unsubscribe: vi.fn()
    })
    const pending = registration.start()

    await vi.advanceTimersByTimeAsync(16000)
    expect(registration.registrationState.value).toBe('slow')
    await registration.refreshPermission()
    expect(register).toHaveBeenCalledOnce()

    request.resolve()
    await pending
    expect(registration.registrationState.value).toBe('registered')
  })

  it('登録の失敗後に一度だけ自動で再試行し、手動でも復旧できる', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const register = vi.fn().mockRejectedValue(new Error('offline'))
    const registration = createNotificationRegistration({
      register,
      unsubscribe: vi.fn()
    })

    await registration.start()
    await vi.advanceTimersByTimeAsync(30000)
    expect(register).toHaveBeenCalledTimes(2)
    expect(registration.registrationState.value).toBe('failed')

    register.mockResolvedValue(undefined)
    await registration.retryRegistration()
    expect(registration.registrationState.value).toBe('registered')
  })

  it('停止時に登録を中断し、遅れて完了しても停止状態を維持する', async () => {
    const request = Promise.withResolvers<void>()
    const register = vi.fn<(signal: AbortSignal) => Promise<void>>(
      () => request.promise
    )
    const registration = createNotificationRegistration({
      register,
      unsubscribe: vi.fn()
    })
    const pending = registration.start()

    registration.stop()
    expect(register.mock.calls[0]?.[0].aborted).toBe(true)
    await registration.refreshPermission()
    await registration.retryRegistration()
    expect(register).toHaveBeenCalledOnce()

    request.resolve()
    await pending
    expect(registration.registrationState.value).toBe('stopped')
  })
})
