import {
  applySinkId,
  masterVolumeToGain,
  resumeOnGesture
} from '/@/lib/qall/audio'

describe('masterVolumeToGain', () => {
  it('maps the displayed percentage to the gain', () => {
    expect(masterVolumeToGain(0.5)).toBe(1)
    expect(masterVolumeToGain(1)).toBe(2)
    expect(masterVolumeToGain(0)).toBe(0)
  })

  it('does not return a negative gain', () => {
    expect(masterVolumeToGain(-1)).toBe(0)
  })
})

describe('applySinkId', () => {
  const contextWith = (
    setSinkId?: (id: string) => Promise<void>,
    state: AudioContextState = 'running'
  ) => ({ setSinkId, state }) as unknown as AudioContext

  it('applies the device', async () => {
    const setSinkId = vi.fn(() => Promise.resolve())
    expect(await applySinkId(contextWith(setSinkId), 'speaker')).toBe('applied')
    expect(setSinkId).toHaveBeenCalledWith('speaker')
  })

  it('does not touch a context that already plays on the device', async () => {
    const setSinkId = vi.fn(() => Promise.resolve())
    expect(await applySinkId(contextWith(setSinkId), '')).toBe('applied')
    expect(setSinkId).not.toHaveBeenCalled()
  })

  it('reports browsers without setSinkId as unsupported', async () => {
    expect(await applySinkId(contextWith(), 'speaker')).toBe('unsupported')
  })

  it('does not touch a closed context', async () => {
    const setSinkId = vi.fn(() => Promise.resolve())
    expect(await applySinkId(contextWith(setSinkId, 'closed'), 'speaker')).toBe(
      'unsupported'
    )
    expect(setSinkId).not.toHaveBeenCalled()
  })

  it('reports a missing device as failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const setSinkId = () =>
      Promise.reject(new DOMException('', 'NotFoundError'))
    expect(await applySinkId(contextWith(setSinkId), 'gone')).toBe('failed')
  })
})

describe('resumeOnGesture', () => {
  it('tries again at every gesture until the context runs', () => {
    const context = { state: 'suspended', resume: vi.fn(async () => undefined) }
    const stop = resumeOnGesture(context as unknown as AudioContext)
    expect(context.resume).toHaveBeenCalledTimes(1)

    document.dispatchEvent(new Event('pointerup'))
    document.dispatchEvent(new Event('touchend'))
    expect(context.resume).toHaveBeenCalledTimes(3)

    context.state = 'running'
    document.dispatchEvent(new Event('pointerup'))
    expect(context.resume).toHaveBeenCalledTimes(3)

    context.state = 'suspended'
    stop()
    document.dispatchEvent(new Event('pointerup'))
    expect(context.resume).toHaveBeenCalledTimes(3)
  })

  it('plays an element the browser stopped', () => {
    const element = document.createElement('audio')
    const play = vi.spyOn(element, 'play').mockResolvedValue()
    const paused = vi.spyOn(element, 'paused', 'get').mockReturnValue(false)
    const stop = resumeOnGesture(element)
    document.dispatchEvent(new Event('pointerup'))
    expect(play).not.toHaveBeenCalled()

    paused.mockReturnValue(true)
    document.dispatchEvent(new Event('pointerup'))
    expect(play).toHaveBeenCalledOnce()

    stop()
    document.dispatchEvent(new Event('pointerup'))
    expect(play).toHaveBeenCalledOnce()
  })
})
