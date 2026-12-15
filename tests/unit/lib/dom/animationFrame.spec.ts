import { createAnimationFrameController } from '/@/lib/dom/animationFrame'

describe('createAnimationFrameController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs only the latest request and clears it before calling back', () => {
    const controller = createAnimationFrameController()
    const first = vi.fn()
    const second = vi.fn(() => {
      expect(controller.isActive).toBe(false)
    })

    controller.request(first)
    controller.request(second)
    expect(controller.isActive).toBe(true)

    vi.advanceTimersToNextFrame()

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledExactlyOnceWith(expect.any(Number))
    expect(controller.isActive).toBe(false)
  })

  it('can cancel a frame scheduled by the current callback', () => {
    const controller = createAnimationFrameController()
    const next = vi.fn()

    controller.request(() => controller.request(next))
    vi.advanceTimersToNextFrame()
    expect(controller.isActive).toBe(true)

    controller.cancel()
    vi.advanceTimersToNextFrame()

    expect(next).not.toHaveBeenCalled()
    expect(controller.isActive).toBe(false)
  })
})
