import {
  applySinkId,
  createMicrophoneContext,
  isSpeakerSelectable,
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

describe('createMicrophoneContext', () => {
  const stubContext = (deviceSampleRate: number, canResample = true) => {
    const contexts: { sampleRate: number; closed: boolean }[] = []
    vi.stubGlobal(
      'AudioContext',
      class {
        closed = false
        readonly sampleRate: number
        constructor(options?: AudioContextOptions) {
          this.sampleRate = options?.sampleRate ?? deviceSampleRate
          contexts.push(this)
        }
        createMediaStreamDestination() {
          return { stream: { sampleRate: this.sampleRate } }
        }
        createMediaStreamSource(stream: { sampleRate: number }) {
          if (!canResample && stream.sampleRate !== this.sampleRate) {
            throw new DOMException('different sample-rate', 'NotSupportedError')
          }
        }
        async close() {
          this.closed = true
        }
      }
    )
    return contexts
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['the rate of the device by default', 44100, undefined, true, 44100],
    ['the requested rate', 44100, 48000, true, 48000],
    ['the rate of the device if it is requested', 48000, 48000, false, 48000],
    ['the rate of the device if others are refused', 44100, 48000, false, 44100]
  ])(
    'uses %s and leaves no other context open',
    (_, deviceRate, requested, canResample, expected) => {
      const contexts = stubContext(deviceRate, canResample)

      const context = createMicrophoneContext(requested)

      expect(context.sampleRate).toBe(expected)
      expect(contexts.filter(c => !c.closed)).toEqual([context])
    }
  )
})

describe('isSpeakerSelectable', () => {
  class Selectable {
    setSinkId = undefined
  }
  Selectable.prototype.setSinkId = (async () => undefined) as never
  class Fixed {}

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['the context', Selectable, Fixed, true],
    ['the context', Fixed, Selectable, false],
    ['the element', undefined, Selectable, true],
    ['the element', undefined, Fixed, false]
  ])(
    'follows %s that plays the voices (%#)',
    (_, context, element, expected) => {
      vi.stubGlobal('AudioContext', context)
      vi.stubGlobal('HTMLMediaElement', element)
      expect(isSpeakerSelectable()).toBe(expected)
    }
  )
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
