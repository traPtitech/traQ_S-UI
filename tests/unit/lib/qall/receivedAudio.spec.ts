import { RemoteAudioTrack } from 'livekit-client'

import { AudioOutput } from '/@/lib/qall/audioOutput'
import { ReceivedAudio } from '/@/lib/qall/receivedAudio'

const settle = () => new Promise(r => setTimeout(r, 0))

class FakeNode {
  readonly outputs = new Set<unknown>()
  readonly gain = {
    value: 0,
    exponentialRampToValueAtTime: vi.fn((value: number) => {
      this.gain.value = value
    })
  }
  constructor(
    readonly context: FakeContext,
    readonly tracks: { name: string }[] = []
  ) {}
  connect(node: unknown) {
    this.outputs.add(node)
  }
  disconnect() {
    this.outputs.clear()
  }
}

class FakeContext {
  static instances: FakeContext[] = []
  state = 'running'
  currentTime = 0
  sinkId = ''
  readonly destination = { name: 'speaker' }
  readonly nodes: FakeNode[] = []
  constructor() {
    FakeContext.instances.push(this)
  }
  setSinkId = vi.fn(async (id: string) => {
    if (id !== '' && !usable.has(id)) throw new DOMException('', 'NotFound')
    this.sinkId = id
  })
  resume = vi.fn(async () => undefined)
  close = vi.fn(async () => undefined)
  private add(node: FakeNode) {
    this.nodes.push(node)
    return node
  }
  createGain = () => this.add(new FakeNode(this))
  createMediaStreamSource = ({ tracks }: { tracks: { name: string }[] }) =>
    this.add(new FakeNode(this, tracks))

  /** 鳴っているトラックと、その大きさ */
  get audible() {
    const gainTo = (node: unknown): number => {
      if (node === this.destination) return 1
      if (!(node instanceof FakeNode)) return 0
      const [next] = node.outputs
      return node.gain.value * gainTo(next)
    }
    return this.nodes
      .filter(node => node.tracks.length > 0 && node.outputs.size > 0)
      .map(node => [node.tracks[0]?.name, gainTo([...node.outputs][0])])
      .filter(([, gain]) => gain !== 0)
  }
}

class FixedContext extends FakeContext {
  override setSinkId = undefined as never
}

class BrokenContext {
  constructor() {
    throw new DOMException('', 'NotSupportedError')
  }
}

/** 使えるスピーカー */
const usable = new Set<string>()

const createVoice = (name: string) => {
  const mediaStreamTrack = Object.assign(new EventTarget(), {
    kind: 'audio',
    name
  }) as unknown as MediaStreamTrack
  const track = new RemoteAudioTrack(
    mediaStreamTrack,
    name,
    {} as RTCRtpReceiver
  )
  const element = document.createElement('audio')
  let sinkId = ''
  Object.defineProperties(element, {
    sinkId: { get: () => sinkId },
    setSinkId: {
      value: async (id: string) => {
        if (id !== '' && !usable.has(id)) throw new DOMException('', 'NotFound')
        sinkId = id
      }
    }
  })
  return {
    track,
    element,
    /** 要素につないでいるトラック */
    connected: () =>
      (element.srcObject as { tracks: unknown[] } | null)?.tracks,
    /** 要素から鳴っている出力先 */
    playedOn: () => (element.muted ? undefined : element.sinkId)
  }
}

describe('ReceivedAudio', () => {
  let chosen = ''
  const onProblem = vi.fn()

  const setUp = (masterVolume = 0.5) => {
    const output = new AudioOutput(() => chosen, onProblem)
    const received = new ReceivedAudio(output, masterVolume)
    onTestFinished(() => {
      received.close()
      output.close()
    })
    return { output, received }
  }

  beforeEach(() => {
    chosen = ''
    usable.clear()
    onProblem.mockClear()
    FakeContext.instances.length = 0
    vi.stubGlobal('AudioContext', FakeContext)
    vi.stubGlobal(
      'MediaStream',
      class {
        constructor(readonly tracks: unknown[] = []) {}
        getTracks = () => this.tracks
        getAudioTracks = () => this.tracks
        getVideoTracks = () => []
        addTrack = (track: unknown) => this.tracks.push(track)
        removeTrack = () => undefined
      }
    )
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ['the context', FakeContext, false, true],
    ['the context', FixedContext, true, false],
    ['the element', BrokenContext, true, true],
    ['the element', BrokenContext, false, false]
  ])(
    'lets the speaker be chosen if %s that plays the voices can change it (%#)',
    (_, context, canElementChange, expected) => {
      vi.stubGlobal('AudioContext', context)
      if (canElementChange) {
        Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
          configurable: true,
          value: async () => undefined
        })
      }
      onTestFinished(() => {
        Reflect.deleteProperty(HTMLMediaElement.prototype, 'setSinkId')
      })

      expect(setUp().received.isSpeakerSelectable).toBe(expected)
    }
  )

  it('plays every voice through one context', async () => {
    const { received } = setUp()
    const [a, b] = [createVoice('a'), createVoice('b')]
    const voiceA = received.play(a.track, a.element, 1)
    received.play(b.track, b.element, 0.5)
    await settle()

    expect(FakeContext.instances).toHaveLength(1)
    const context = FakeContext.instances[0]
    expect(context?.audible).toEqual([
      ['a', 1],
      ['b', 0.5]
    ])
    // chromeだと一回要素に入れないと上手く再生してくれない
    expect(a.connected()).toEqual([a.track.mediaStreamTrack])
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2)
    expect([a.playedOn(), b.playedOn()]).toEqual([undefined, undefined])

    voiceA.stop()
    expect(a.connected()).toBeUndefined()
    expect(context?.audible).toEqual([['b', 0.5]])
    // 残るのは、もう1人の声と、その音量と、主音量
    expect(context?.nodes.filter(n => n.outputs.size > 0)).toHaveLength(3)
    expect(context?.close).not.toHaveBeenCalled()

    received.close()
    expect(b.connected()).toBeUndefined()
    expect(context?.audible).toEqual([])
    expect(context?.close).toHaveBeenCalledOnce()
  })

  it('follows the volume of each person and the master volume', async () => {
    const { received } = setUp(0.5)
    const [a, b] = [createVoice('a'), createVoice('b')]
    const voiceA = received.play(a.track, a.element, 1)
    received.play(b.track, b.element, 1)
    await settle()

    voiceA.setVolume(2)
    received.setMasterVolume(0.25)
    expect(FakeContext.instances[0]?.audible).toEqual([
      ['a', 1],
      ['b', 0.5]
    ])
  })

  it('plays again on another speaker after the used one is gone', async () => {
    usable.add('headset')
    chosen = 'headset'
    const { output, received } = setUp()
    const a = createVoice('a')
    received.play(a.track, a.element, 1)
    await settle()
    const context = FakeContext.instances[0]
    if (!context) throw new Error('no context')
    context.resume.mockClear()

    // 使っているスピーカーが外れると、音が止まるブラウザがある
    context.state = 'suspended'
    usable.clear()
    chosen = 'monitor'
    output.settleMicrophone()
    await settle()
    expect(context.sinkId).toBe('')
    expect(context.resume).toHaveBeenCalledOnce()
  })

  it('leaves its context alone once closed', async () => {
    const { output, received } = setUp()
    await settle()
    const context = FakeContext.instances[0]
    if (!context) throw new Error('no context')
    received.close()
    context.resume.mockClear()
    context.state = 'suspended'

    document.dispatchEvent(new Event('pointerup'))
    output.update()
    await settle()
    expect(context.resume).not.toHaveBeenCalled()
  })

  it('plays nothing until the speaker is decided', async () => {
    chosen = 'headset'
    const { output, received } = setUp()
    const a = createVoice('a')
    received.play(a.track, a.element, 1)
    await settle()
    const context = FakeContext.instances[0]
    expect(context?.audible).toEqual([])
    expect(a.playedOn()).toBeUndefined()

    usable.add('headset')
    output.settleMicrophone()
    await settle()
    expect(context?.sinkId).toBe('headset')
    expect(context?.audible).toEqual([['a', 1]])
  })

  describe('while another speaker is being chosen', () => {
    /** ヘッドセットで1人の声が鳴っている */
    const setUpPlaying = async () => {
      usable.add('headset')
      chosen = 'headset'
      const { output, received } = setUp()
      output.settleMicrophone()
      const a = createVoice('a')
      received.play(a.track, a.element, 1)
      await settle()
      const context = FakeContext.instances[0]
      if (!context) throw new Error('no context')
      expect(context.audible).toEqual([['a', 1]])
      const choose = async (id: string) => {
        chosen = id
        output.update()
        await settle()
      }
      const enter = (name: string) => {
        const { track, element } = createVoice(name)
        return received.play(track, element, 1)
      }
      return { context, choose, enter }
    }

    it('does not start a new voice on the previous one, and keeps the others playing', async () => {
      const { context, choose, enter } = await setUpPlaying()
      let apply = (): void => undefined
      context.setSinkId.mockImplementationOnce(async id => {
        await new Promise<void>(resolve => {
          apply = resolve
        })
        context.sinkId = id
      })

      await choose('monitor')
      enter('b')
      enter('c').stop()
      await settle()
      expect(context.audible).toEqual([['a', 1]])

      apply()
      await settle()
      expect(context.sinkId).toBe('monitor')
      expect(context.audible).toEqual([
        ['a', 1],
        ['b', 1]
      ])
      // 2人の声と、その音量と、主音量だけが残る
      expect(context.nodes.filter(n => n.outputs.size > 0)).toHaveLength(5)
    })

    it('does not start a new voice on a speaker being left again', async () => {
      const { context, choose, enter } = await setUpPlaying()
      let apply = (): void => undefined
      context.setSinkId.mockImplementation(async id => {
        await new Promise<void>(resolve => {
          apply = resolve
        })
        context.sinkId = id
      })

      await choose('monitor')
      await choose('headset')
      enter('b')
      expect(context.audible).toEqual([['a', 1]])
      apply()
      await settle()
      expect(context.sinkId).toBe('monitor')
      expect(context.audible).toEqual([['a', 1]])

      apply()
      await settle()
      expect(context.sinkId).toBe('headset')
      expect(context.audible).toEqual([
        ['a', 1],
        ['b', 1]
      ])
    })

    it('keeps a new voice waiting after no speaker could be used', async () => {
      const { context, choose, enter } = await setUpPlaying()
      const setSinkId = context.setSinkId.getMockImplementation()
      if (!setSinkId) throw new Error('setSinkId is not implemented')
      context.setSinkId.mockRejectedValue(new DOMException('', 'AbortError'))

      await choose('monitor')
      expect(onProblem).toHaveBeenCalledExactlyOnceWith('failed')
      enter('b')
      await settle()
      expect(context.audible).toEqual([['a', 1]])

      context.setSinkId.mockImplementation(setSinkId)
      await choose('headset')
      expect(context.sinkId).toBe('headset')
      expect(context.audible).toEqual([
        ['a', 1],
        ['b', 1]
      ])
    })
  })

  it('starts a new voice at once while only the connected devices are listed again', async () => {
    usable.add('headset')
    chosen = 'headset'
    const { output, received } = setUp()
    await settle()
    // 前面にないあいだ、一覧を返さないブラウザがある
    vi.stubGlobal('navigator', {
      mediaDevices: { enumerateDevices: () => new Promise(() => undefined) }
    })
    output.update()
    await settle()

    const a = createVoice('a')
    received.play(a.track, a.element, 1)
    expect(FakeContext.instances[0]?.audible).toEqual([['a', 1]])
  })

  describe('where Web Audio is not available', () => {
    beforeEach(() => {
      vi.stubGlobal('AudioContext', BrokenContext)
    })

    it('plays every voice through its element on the chosen speaker', async () => {
      usable.add('headset')
      chosen = 'headset'
      const { output, received } = setUp()
      const [a, b] = [createVoice('a'), createVoice('b')]
      const voiceA = received.play(a.track, a.element, 1)
      // 出力先が決まる前に鳴らすと、既定のスピーカーから出る
      expect(a.playedOn()).toBeUndefined()
      await settle()
      received.play(b.track, b.element, 1)
      await settle()
      expect([a.playedOn(), b.playedOn()]).toEqual(['headset', 'headset'])

      usable.add('monitor')
      chosen = 'monitor'
      const play = vi.mocked(HTMLMediaElement.prototype.play).mockClear()
      output.update()
      await settle()
      expect([a.playedOn(), b.playedOn()]).toEqual(['monitor', 'monitor'])
      expect(play.mock.contexts).toEqual([a.element, b.element])

      voiceA.stop()
      chosen = 'headset'
      output.update()
      await settle()
      expect([a.playedOn(), b.playedOn()]).toEqual(['monitor', 'headset'])
      expect(onProblem).not.toHaveBeenCalled()
    })

    it('stays on the chosen speaker when LiveKit moves its tracks to another', async () => {
      usable.add('headset').add('speaker')
      chosen = 'headset'
      const { received } = setUp()
      const a = createVoice('a')
      received.play(a.track, a.element, 1)
      await settle()

      // LiveKitは、デバイスの抜き差しで一覧の最初のスピーカーに替えることがある。Safariでは替えない
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
        'Mozilla/5.0 (X11; Linux x86_64) Chrome/148.0.0.0'
      )
      await a.track.setSinkId('speaker')

      expect(a.playedOn()).toBe('headset')
    })

    it('plays another track of the same element only after the speaker is decided', async () => {
      usable.add('headset')
      chosen = 'headset'
      const { received } = setUp()
      const [a, b] = [createVoice('a'), createVoice('b')]
      const voice = received.play(a.track, a.element, 1)
      await settle()
      expect(a.playedOn()).toBe('headset')

      voice.stop()
      received.play(b.track, a.element, 1)
      expect(a.playedOn()).toBeUndefined()
      expect(a.connected()).toEqual([b.track.mediaStreamTrack])
      await settle()
      expect(a.playedOn()).toBe('headset')
    })

    it('tells once when the chosen speaker cannot be used', async () => {
      chosen = 'headset'
      const { output, received } = setUp()
      const [a, b] = [createVoice('a'), createVoice('b')]
      received.play(a.track, a.element, 1)
      received.play(b.track, b.element, 1)
      await settle()
      expect([a.playedOn(), b.playedOn()]).toEqual([undefined, undefined])

      output.settleMicrophone()
      await settle()
      expect([a.playedOn(), b.playedOn()]).toEqual(['', ''])
      expect(onProblem).toHaveBeenCalledExactlyOnceWith('fallback')
    })

    it('follows the volumes up to the loudest an element can be', () => {
      const { received } = setUp(0.25)
      const { track, element } = createVoice('a')
      const voice = received.play(track, element, 1)
      expect(element.volume).toBe(0.5)

      voice.setVolume(0.5)
      expect(element.volume).toBe(0.25)

      received.setMasterVolume(1)
      expect(element.volume).toBe(1)
      voice.setVolume(2)
      expect(element.volume).toBe(1)

      voice.stop()
      received.setMasterVolume(0)
      expect(element.volume).toBe(1)
    })

    it('keeps playing an element taken out of the page', async () => {
      const { received } = setUp()
      const { track, element } = createVoice('a')
      document.body.append(element)
      const voice = received.play(track, element, 1)
      await settle()
      const play = vi.mocked(element.play)
      play.mockClear()

      // ブラウザが割り込みで止めたものは、すぐに動かし直さない
      element.dispatchEvent(new Event('pause'))
      expect(play).not.toHaveBeenCalled()

      element.remove()
      element.dispatchEvent(new Event('pause'))
      expect(play).toHaveBeenCalledOnce()

      voice.stop()
      element.dispatchEvent(new Event('pause'))
      expect(play).toHaveBeenCalledOnce()
    })

    it('plays an element the browser stopped at the next gesture', async () => {
      const { received } = setUp()
      const { track, element } = createVoice('a')
      const voice = received.play(track, element, 1)
      await settle()
      const play = vi.mocked(element.play)
      play.mockClear()

      document.dispatchEvent(new Event('pointerup'))
      expect(play).toHaveBeenCalledOnce()

      voice.stop()
      document.dispatchEvent(new Event('pointerup'))
      expect(play).toHaveBeenCalledOnce()
    })
  })
})
