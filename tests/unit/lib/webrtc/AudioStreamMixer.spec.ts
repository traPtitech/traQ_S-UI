import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })

const createContext = () => {
  const sources: EventTarget[] = []
  const gains: { value: number }[] = []
  const context = {
    state: 'suspended' as AudioContextState,
    destination: {},
    resume: vi.fn(async () => {
      context.state = 'running'
    }),
    suspend: vi.fn(async () => {
      context.state = 'suspended'
    }),
    createGain: () => {
      const gain = { value: 1 }
      gains.push(gain)
      return { ...node(), gain }
    },
    createMediaStreamDestination: () => ({ ...node(), stream: {} }),
    createMediaStreamSource: () => node(),
    decodeAudioData: vi.fn(async () => ({})),
    createBufferSource: () => {
      const source = Object.assign(new EventTarget(), node(), {
        start: vi.fn()
      })
      sources.push(source)
      return source
    }
  }
  return { context, sources, gains }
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

  it('plays the sounds at the master volume, like the voices', async () => {
    const { context, gains } = createContext()
    const mixer = new AudioStreamMixer(context as unknown as AudioContext, 0.5)
    await mixer.initializePromise
    const values = () => gains.map(gain => gain.value)
    expect(values()).toEqual([1])

    mixer.setMasterVolume(0.25)
    void mixer.playFileSource('qall_joined')

    expect(values()).toEqual([0.5, 0.09375])
  })

  it('keeps the context running while another sound plays', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(context as unknown as AudioContext, 1)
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
    const mixer = new AudioStreamMixer(context as unknown as AudioContext, 1)
    await mixer.initializePromise

    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(1))
    sources[0]?.dispatchEvent(new Event('ended'))
    await joined

    expect(context.suspend).toHaveBeenCalledOnce()
  })

  it('suspends the context it resumed even if the last sound began while running', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(context as unknown as AudioContext, 1)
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

  it('does not count a sound that could not be played', async () => {
    const { context, sources } = createContext()
    const mixer = new AudioStreamMixer(context as unknown as AudioContext, 1)
    await mixer.initializePromise
    context.resume.mockRejectedValueOnce(new Error('not allowed'))
    await expect(mixer.playFileSource('qall_start')).rejects.toThrow(
      'not allowed'
    )
    context.suspend.mockClear()

    const joined = mixer.playFileSource('qall_joined')
    await vi.waitFor(() => expect(sources).toHaveLength(2))
    sources[1]?.dispatchEvent(new Event('ended'))
    await joined
    expect(context.suspend).toHaveBeenCalledOnce()
  })

  it('finishes a sound even if the context cannot be suspended or resumed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { context, sources } = createContext()
      const mixer = new AudioStreamMixer(context as unknown as AudioContext, 1)
      await mixer.initializePromise
      // 閉じたcontextは再開も停止もできない
      context.resume.mockImplementation(() => new Promise(() => undefined))
      context.suspend.mockRejectedValue(new Error('closed'))

      const playing = mixer.playFileSource('qall_end')
      await vi.waitFor(() => expect(sources).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(playing).resolves.toBeUndefined()
      expect(context.suspend).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
