import { listDevicesWithMicrophone } from '/@/lib/qall/deviceList'

describe('listDevicesWithMicrophone', () => {
  const stop = vi.fn()
  const getUserMedia = vi.fn()
  const enumerateDevices = vi.fn()
  const stream = { getTracks: () => [{ stop }] }
  const microphone = {
    kind: 'audioinput',
    deviceId: 'mic',
    label: 'Microphone'
  }

  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices }
    })
  })

  it('lists the devices while the microphone is open', async () => {
    getUserMedia.mockResolvedValue(stream)
    // 使っている間しか名前を返さないブラウザと同じにする
    enumerateDevices.mockImplementation(async () =>
      stop.mock.calls.length === 0 ? [microphone] : []
    )

    await expect(
      listDevicesWithMicrophone(new AbortController().signal)
    ).resolves.toEqual([microphone])
    expect(stop).toHaveBeenCalledOnce()
  })

  it('stops the microphone without waiting for the list when aborted', async () => {
    let list: (devices: unknown[]) => void = () => undefined
    getUserMedia.mockResolvedValue(stream)
    enumerateDevices.mockReturnValue(new Promise(resolve => (list = resolve)))
    const controller = new AbortController()
    const listing = listDevicesWithMicrophone(controller.signal)
    await vi.waitFor(() => expect(enumerateDevices).toHaveBeenCalled())
    expect(stop).not.toHaveBeenCalled()

    controller.abort()
    expect(stop).toHaveBeenCalled()

    list([microphone])
    await expect(listing).resolves.toBeUndefined()
  })

  it('stops a microphone that is allowed after being aborted', async () => {
    let allow: (value: unknown) => void = () => undefined
    getUserMedia.mockReturnValue(new Promise(resolve => (allow = resolve)))
    const controller = new AbortController()
    const listing = listDevicesWithMicrophone(controller.signal)

    controller.abort()
    allow(stream)

    await expect(listing).resolves.toBeUndefined()
    expect(stop).toHaveBeenCalled()
    expect(enumerateDevices).not.toHaveBeenCalled()
  })
})
