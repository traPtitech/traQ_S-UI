import { Track } from 'livekit-client'

import { createBackgroundProcessor } from '/@/lib/webrtc/backgroundProcessor'

const { startProcessing, stopProcessing } = vi.hoisted(() => ({
  startProcessing: vi.fn(),
  stopProcessing: vi.fn()
}))

vi.mock('@shiguredo/virtual-background', () => ({
  VirtualBackgroundProcessor: class {
    getProcessedTrack = () => undefined
    startProcessing = startProcessing
    stopProcessing = stopProcessing
  }
}))

const input = { kind: Track.Kind.Video, track: {} as MediaStreamTrack } as const

describe('createBackgroundProcessor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('reuses the background on restart and releases it when stopped', async () => {
    const image = { close: vi.fn() }
    const loadImage = vi.fn().mockResolvedValue(image)
    vi.stubGlobal('createImageBitmap', loadImage)

    const file = new File([], 'background.png', { type: 'image/png' })
    const processor = createBackgroundProcessor('file', file)

    await processor.init(input)
    await processor.restart(input)

    expect(loadImage).toHaveBeenCalledOnce()
    expect(startProcessing).toHaveBeenCalledTimes(2)
    expect(image.close).not.toHaveBeenCalled()

    await processor.destroy()
    expect(image.close).toHaveBeenCalledOnce()
  })

  it('releases an image while the model is still loading', async () => {
    const image = { close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image))
    const model = Promise.withResolvers<void>()
    startProcessing.mockReturnValueOnce(model.promise)
    const controller = new AbortController()
    const file = new File([], 'background.png', { type: 'image/png' })
    const processor = createBackgroundProcessor('file', file, controller.signal)
    const loading = processor.init(input)
    await vi.waitFor(() => expect(startProcessing).toHaveBeenCalledOnce())

    controller.abort()
    expect(image.close).toHaveBeenCalledOnce()

    model.resolve()
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    expect(image.close).toHaveBeenCalledOnce()
    expect(stopProcessing).toHaveBeenCalledOnce()
  })

  it('releases the background if initialization fails', async () => {
    const image = { close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image))
    startProcessing.mockRejectedValueOnce(new Error('initialization failed'))

    const file = new File([], 'background.png', { type: 'image/png' })
    const processor = createBackgroundProcessor('file', file)

    await expect(processor.init(input)).rejects.toThrow('initialization failed')
    expect(stopProcessing).toHaveBeenCalledOnce()
    expect(image.close).toHaveBeenCalledOnce()
  })
})
