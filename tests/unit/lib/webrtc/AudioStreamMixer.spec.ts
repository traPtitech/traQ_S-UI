import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import type ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })

const createContext = () => {
  const sources: EventTarget[] = []
  const context = {
    state: 'suspended' as AudioContextState,
    destination: {},
    resume: vi.fn(async () => {
      context.state = 'running'
    }),
    suspend: vi.fn(async () => {
      context.state = 'suspended'
    }),
    createGain: () => ({ ...node(), gain: { value: 1 } }),
    createGainNode: () => node(),
    createMediaStreamDestination: () => ({ ...node(), stream: {} }),
    createMediaStreamSource: () => node(),
    createAnalyserNode: () => node(),
    decodeAudio: vi.fn(async () => ({})),
    createBufferSourceNode: () => {
      const source = Object.assign(new EventTarget(), node(), {
        start: vi.fn()
      })
      sources.push(source)
      return source
    }
  }
  return { context, sources }
}

describe('AudioStreamMixer', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(0) }))
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the context running while another sound plays', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(
      context as unknown as ExtendedAudioContext,
      1
    )
    await mixer.initializePromise

    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(1))
    const end = mixer.playFileSource('qall_end')
    await vi.waitFor(() => expect(sources).toHaveLength(2))

    sources[0]?.dispatchEvent(new Event('ended'))
    await joined
    expect(context.suspend).not.toHaveBeenCalled()

    sources[1]?.dispatchEvent(new Event('ended'))
    await end
    // 効果音のために動かしたので、最後の効果音で止める
    expect(context.suspend).toHaveBeenCalledOnce()
  })

  it('suspends the context again after the sound it resumed for', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(
      context as unknown as ExtendedAudioContext,
      1
    )
    await mixer.initializePromise

    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(1))
    sources[0]?.dispatchEvent(new Event('ended'))
    await joined

    expect(context.suspend).toHaveBeenCalledOnce()
  })

  it('suspends the context it resumed even if the last sound began while running', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(
      context as unknown as ExtendedAudioContext,
      1
    )
    await mixer.initializePromise

    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(1))
    const end = mixer.playFileSource('qall_end')
    await vi.waitFor(() => expect(sources).toHaveLength(2))
    sources[0]?.dispatchEvent(new Event('ended'))
    await joined
    sources[1]?.dispatchEvent(new Event('ended'))
    await end

    expect(context.state).toBe('suspended')
  })

  it('finishes a sound even if the context cannot be suspended or resumed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { context, sources } = createContext()
      const mixer = new AudioStreamMixer(
        context as unknown as ExtendedAudioContext,
        1
      )
      await mixer.initializePromise
      // 閉じたcontextは再開も停止もできない
      context.resume.mockImplementation(() => new Promise(() => undefined))
      const suspending = Promise.reject(new Error('closed'))
      const handled = vi.spyOn(suspending, 'catch')
      context.suspend.mockReturnValue(suspending)

      const playing = mixer.playFileSource('qall_end')
      await vi.waitFor(() => expect(sources).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(playing).resolves.toBeUndefined()
      // 止められなかったことは無視する
      expect(handled).toHaveBeenCalled()
      suspending.catch(() => undefined)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the context running for the call audio', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(
      context as unknown as ExtendedAudioContext,
      1
    )
    await mixer.initializePromise
    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(1))
    const stream = { getAudioTracks: () => [{}] } as unknown as MediaStream
    await mixer.addAndPlayStream('someone', stream)
    sources[0]?.dispatchEvent(new Event('ended'))
    await joined

    expect(context.suspend).not.toHaveBeenCalled()
  })
})
