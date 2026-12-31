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
    const send = vi.fn()

    const registration = createNotificationRegistration({
      getToken: async () => 'token',
      registerDevice: send
    })

    await registration.start()
    expect(send).not.toHaveBeenCalled()

    await registration.requestPermission()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledWith('token')
    expect(registration.registrationState.value).toBe('registered')
  })

  it('取得が遅くても復帰時に重複登録せず、完了を待つ', async () => {
    const token = Promise.withResolvers<string>()
    const fetchToken = vi.fn(() => token.promise)
    const send = vi.fn()
    const registration = createNotificationRegistration({
      getToken: fetchToken,
      registerDevice: send
    })
    const pending = registration.start()

    await vi.advanceTimersByTimeAsync(16000)
    expect(registration.registrationState.value).toBe('slow')
    await registration.refreshPermission()
    expect(fetchToken).toHaveBeenCalledTimes(1)

    token.resolve('late')
    await pending
    expect(send).toHaveBeenCalledWith('late')
    expect(registration.registrationState.value).toBe('registered')
  })

  it('登録の失敗後に一度だけ自動で再試行し、手動でも復旧できる', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const send = vi.fn().mockRejectedValue(new Error('offline'))

    const registration = createNotificationRegistration({
      getToken: async () => 'token',
      registerDevice: send
    })

    await registration.start()
    await vi.advanceTimersByTimeAsync(30000)
    expect(send).toHaveBeenCalledTimes(2)
    expect(registration.registrationState.value).toBe('failed')

    send.mockResolvedValue(undefined)
    await registration.retryRegistration()
    expect(registration.registrationState.value).toBe('registered')
  })

  it('ログアウト後に取得したトークンを送信しない', async () => {
    const token = Promise.withResolvers<string>()
    const send = vi.fn()
    const registration = createNotificationRegistration({
      getToken: () => token.promise,
      registerDevice: send
    })
    const pending = registration.start()
    registration.stop()
    await registration.refreshPermission()
    await registration.retryRegistration()
    expect(registration.registrationState.value).toBe('stopped')

    token.resolve('obsolete')
    await pending
    expect(send).not.toHaveBeenCalled()
  })
})
