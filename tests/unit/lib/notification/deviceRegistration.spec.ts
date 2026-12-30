import { createDeviceRegistration } from '/@/lib/notification/deviceRegistration'

describe('device registration', () => {
  const getToken = vi.fn(async () => 'token')
  const register = vi.fn(async (_token: string) => undefined)
  let device: ReturnType<typeof createDeviceRegistration>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    getToken.mockReset()
    register.mockReset()
    device = createDeviceRegistration(() => true, getToken, register)
  })

  afterEach(() => {
    device.stop()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('時間がかかってもトークンを受け取って登録する', async () => {
    const token = Promise.withResolvers<string>()
    getToken.mockReturnValueOnce(token.promise)
    device.start()
    await vi.advanceTimersByTimeAsync(20000)
    expect(device.state.value).toBe('slow')

    token.resolve('late')
    await vi.advanceTimersByTimeAsync(0)
    expect(register).toHaveBeenCalledExactlyOnceWith(
      'late',
      expect.any(AbortSignal)
    )
    expect(device.state.value).toBe('registered')
  })

  it('取得と登録の失敗をそれぞれ再試行し、回数に上限を設ける', async () => {
    getToken.mockRejectedValueOnce(new Error())
    register.mockRejectedValue(new Error())
    device.start()
    await vi.runAllTimersAsync()

    expect(getToken).toHaveBeenCalledTimes(3)
    expect(register).toHaveBeenCalledTimes(2)
    expect(device.state.value).toBe('failed')

    register.mockResolvedValue(undefined)
    window.dispatchEvent(new Event('online'))
    await vi.runAllTimersAsync()
    expect(device.state.value).toBe('registered')
  })

  it('手動再試行後に古いトークンを登録しない', async () => {
    const token = Promise.withResolvers<string>()
    getToken.mockReturnValueOnce(token.promise)
    device.start()
    await vi.advanceTimersByTimeAsync(20000)
    device.retry()
    token.resolve('old')
    await vi.runAllTimersAsync()

    expect(register).toHaveBeenCalledExactlyOnceWith(
      'token',
      expect.any(AbortSignal)
    )
  })

  it('取得中に登録不可になるとタイマーを解除して待機状態に戻る', async () => {
    const allowed = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    device = createDeviceRegistration(allowed, getToken, register)
    device.start()
    await vi.runAllTimersAsync()

    expect(register).not.toHaveBeenCalled()
    expect(device.state.value).toBe('idle')
  })

  it('ログアウト後は取得中のトークンを登録しない', async () => {
    device.start()
    device.stop()
    window.dispatchEvent(new Event('online'))
    await vi.runAllTimersAsync()

    expect(register).not.toHaveBeenCalled()
  })

  it.each([400, 401, 403])(
    'HTTP %i では手動再試行のみ受け付ける',
    async status => {
      register.mockRejectedValueOnce({
        isAxiosError: true,
        response: { status }
      })
      device.start()
      await vi.runAllTimersAsync()
      window.dispatchEvent(new Event('online'))
      await vi.runAllTimersAsync()
      expect(register).toHaveBeenCalledTimes(1)
      expect(device.state.value).toBe('failed')

      device.retry()
      await vi.runAllTimersAsync()
      expect(device.state.value).toBe('registered')
    }
  )

  it.each([408, 429, 503])('HTTP %i では自動再試行する', async status => {
    register.mockRejectedValueOnce({ isAxiosError: true, response: { status } })
    device.start()
    await vi.runAllTimersAsync()
    expect(register).toHaveBeenCalledTimes(2)
    expect(device.state.value).toBe('registered')
  })
})
