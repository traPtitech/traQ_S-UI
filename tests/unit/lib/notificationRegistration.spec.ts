import { createNotificationRegistration } from '/@/lib/notification/registration'

const createDevice = () => ({
  register: vi
    .fn<(signal: AbortSignal) => Promise<void>>()
    .mockResolvedValue(undefined),
  hasSubscription: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
  unsubscribe: vi.fn()
})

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
    const device = createDevice()
    const registration = createNotificationRegistration(device)

    await registration.start()
    expect(device.register).not.toHaveBeenCalled()

    await registration.requestPermission()
    await vi.advanceTimersByTimeAsync(0)
    expect(device.register).toHaveBeenCalledOnce()
    expect(registration.registrationState.value).toBe('registered')
  })

  it('購読の確認中に再ログインしたら以前の確認結果を破棄する', async () => {
    const device = createDevice()
    const check = Promise.withResolvers<boolean>()
    device.hasSubscription.mockReturnValueOnce(check.promise)
    const registration = createNotificationRegistration(device)
    await registration.start()

    const pending = registration.resume()
    expect(device.hasSubscription).toHaveBeenCalledOnce()
    registration.stop()
    await registration.start()

    check.resolve(false)
    await pending

    expect(device.register).toHaveBeenCalledTimes(2)
    expect(registration.registrationState.value).toBe('registered')
  })

  it('購読の確認に失敗したら登録状態を維持し、次の復帰時に再確認する', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const device = createDevice()
    device.hasSubscription
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(false)
    const registration = createNotificationRegistration(device)
    await registration.start()

    await registration.resume()
    expect(device.register).toHaveBeenCalledOnce()
    expect(registration.registrationState.value).toBe('registered')

    await registration.resume()
    expect(device.register).toHaveBeenCalledTimes(2)
  })

  it('取得が遅くても復帰時に重複登録せず、完了を待つ', async () => {
    const request = Promise.withResolvers<void>()
    const device = createDevice()
    device.register.mockReturnValueOnce(request.promise)
    const registration = createNotificationRegistration(device)
    const pending = registration.start()

    await vi.advanceTimersByTimeAsync(16000)
    expect(registration.registrationState.value).toBe('slow')
    await registration.refreshPermission()
    expect(device.register).toHaveBeenCalledOnce()

    request.resolve()
    await pending
    expect(registration.registrationState.value).toBe('registered')
  })

  it('登録の失敗後に一度だけ自動で再試行し、手動でも復旧できる', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const device = createDevice()
    device.register.mockRejectedValue(new Error('offline'))
    const registration = createNotificationRegistration(device)

    await registration.start()
    await vi.advanceTimersByTimeAsync(30000)
    expect(device.register).toHaveBeenCalledTimes(2)
    expect(registration.registrationState.value).toBe('failed')

    device.register.mockResolvedValue(undefined)
    await registration.retryRegistration()
    expect(registration.registrationState.value).toBe('registered')
  })

  it('停止時に登録を中断し、遅れて完了しても停止状態を維持する', async () => {
    const request = Promise.withResolvers<void>()
    const device = createDevice()
    device.register.mockReturnValueOnce(request.promise)
    const registration = createNotificationRegistration(device)
    const pending = registration.start()

    registration.stop()
    expect(device.register.mock.calls[0]?.[0].aborted).toBe(true)
    await registration.refreshPermission()
    await registration.retryRegistration()
    expect(device.register).toHaveBeenCalledOnce()

    request.resolve()
    await pending
    expect(registration.registrationState.value).toBe('stopped')
  })
})
