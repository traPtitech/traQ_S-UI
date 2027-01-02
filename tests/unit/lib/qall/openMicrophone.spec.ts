import { withOpenMicrophone } from '/@/lib/qall/openMicrophone'

describe('withOpenMicrophone', () => {
  const stop = vi.fn()
  const getUserMedia = vi.fn()
  const operation = vi.fn()
  const stream = { getTracks: () => [{ stop }] }

  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia }
    })
  })

  it('keeps the microphone open until the operation ends', async () => {
    getUserMedia.mockResolvedValue(stream)
    operation.mockImplementation(async () => {
      await Promise.resolve()
      expect(stop).not.toHaveBeenCalled()
    })

    await expect(
      withOpenMicrophone(new AbortController().signal, operation)
    ).resolves.toBe(true)
    expect(operation).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('does nothing when the microphone is refused', async () => {
    getUserMedia.mockRejectedValue(new DOMException('', 'NotAllowedError'))

    await expect(
      withOpenMicrophone(new AbortController().signal, operation)
    ).resolves.toBe(false)
    expect(operation).not.toHaveBeenCalled()
  })

  it('stops the microphone without waiting for the operation when aborted', async () => {
    getUserMedia.mockResolvedValue(stream)
    operation.mockReturnValue(new Promise(() => undefined))
    const controller = new AbortController()
    void withOpenMicrophone(controller.signal, operation)
    await vi.waitFor(() => expect(operation).toHaveBeenCalled())
    expect(stop).not.toHaveBeenCalled()

    controller.abort()
    expect(stop).toHaveBeenCalled()
  })

  it('stops a microphone that is allowed after being aborted', async () => {
    let allow: (value: unknown) => void = () => undefined
    getUserMedia.mockReturnValue(new Promise(resolve => (allow = resolve)))
    const controller = new AbortController()
    const running = withOpenMicrophone(controller.signal, operation)

    controller.abort()
    allow(stream)

    await running
    expect(stop).toHaveBeenCalled()
    expect(operation).not.toHaveBeenCalled()
  })
})
