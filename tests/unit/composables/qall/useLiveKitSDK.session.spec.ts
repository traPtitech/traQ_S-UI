import { isRef } from 'vue'

import type * as LiveKit from 'livekit-client'
import { ConnectionState, RoomEvent, Track, TrackEvent } from 'livekit-client'

import type * as QallAudio from '/@/lib/qall/audio'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}
const defer = <T = void>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

const fake = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void
  const log: string[] = []
  let sidCounter = 0

  /**
   * 指定した操作のn回目を失敗させるか、返ってこなくする。
   * lateは、効果が届いたあとに時間切れで失敗する。holdは、releaseするまで返ってこない。
   * rejectTwiceは、やり直しも失敗させる。stopは、つながらないまま待ったLiveKitのように、公開するトラックを止めて失敗する
   */
  const faults = {
    target: undefined as
      | {
          op: string
          index: number
          mode: 'reject' | 'rejectTwice' | 'hang' | 'late' | 'hold' | 'stop'
        }
      | undefined,
    release: (): void => undefined,
    counts: new Map<string, number>(),
    /** 指定した失敗を起こしたか */
    fired: false,
    /** 効果が届いたあとに失敗させられる操作 */
    lateOps: new Set<string>(),
    /** 渡したトラックを止めて失敗させられる操作 */
    stopOps: new Set<string>()
  }
  const isTargeted = (op: string, index: number) => {
    const { target } = faults
    if (target?.op !== op) return false
    const isSecond = target.mode === 'rejectTwice' && index === target.index + 1
    return index === target.index || isSecond
  }
  const checkpoint = async (op: string, track?: FakeTrack) => {
    const count = (faults.counts.get(op) ?? 0) + 1
    faults.counts.set(op, count)
    if (track) faults.stopOps.add(op)
    const mode = isTargeted(op, count) ? faults.target?.mode : undefined
    if (mode && mode !== 'late') faults.fired = true
    if (mode === 'hold') {
      await new Promise<void>(resolve => {
        faults.release = resolve
      })
    }
    if (mode === 'hang') await new Promise(() => undefined)
    if (mode === 'stop') track?.stop()
    if (mode === 'reject' || mode === 'rejectTwice' || mode === 'stop') {
      throw new Error(`injected failure of ${op}`)
    }
    return count
  }
  const failLate = (op: string, index: number) => {
    faults.lateOps.add(op)
    if (isTargeted(op, index) && faults.target?.mode === 'late') {
      faults.fired = true
      throw new Error(`injected late failure of ${op}`)
    }
  }

  /** ブラウザから借りたままのもの。返したら除く */
  const borrowed = new Map<unknown, string>()

  class FakeTrack {
    kind: string
    source: string
    sid?: string
    static instances: FakeTrack[] = []
    stopped = false
    isUserProvided = true
    constructor(kind: string, source = 'unknown') {
      this.kind = kind
      this.source = source
      FakeTrack.instances.push(this)
    }
    stop() {
      this.stopped = true
    }
    listeners = new Map<string, Set<() => void>>()
    addEventListener(type: string, listener: () => void) {
      this.listeners.set(
        type,
        (this.listeners.get(type) ?? new Set()).add(listener)
      )
    }
    removeEventListener(type: string, listener: () => void) {
      this.listeners.get(type)?.delete(listener)
    }
    on(type: string, listener: () => void) {
      this.addEventListener(type, listener)
      return this
    }
    once(type: string, listener: () => void) {
      const wrapped = () => {
        this.off(type, listener)
        listener()
      }
      this.onceListeners.set(listener, wrapped)
      return this.on(type, wrapped)
    }
    private readonly onceListeners = new Map<() => void, () => void>()
    off(type: string, listener: () => void) {
      this.removeEventListener(
        type,
        this.onceListeners.get(listener) ?? listener
      )
      return this
    }
    setMuted(muted: boolean) {
      this.isMuted = muted
      this.listeners
        .get(muted ? TrackEvent.Muted : TrackEvent.Unmuted)
        ?.forEach(listener => listener())
    }
    /** 機器が外れたときのように、止めずに終わらせる */
    end() {
      this.stopped = true
      this.listeners.get('ended')?.forEach(listener => listener())
    }
    get readyState() {
      return this.stopped ? 'ended' : 'live'
    }
    getSettings() {
      return { deviceId: `${this.source}-id` }
    }
    get mediaStreamTrack(): {
      readyState: string
      addEventListener: (type: string, listener: () => void) => void
    } {
      return {
        readyState: this.readyState,
        addEventListener: () => undefined
      }
    }
    isMuted = false
    mute = vi.fn(async () => this.setMuted(true))
    unmute = vi.fn(async () => this.setMuted(false))
    restartTrack = vi.fn(async () => undefined)
  }

  class FakeRoom {
    static instances: FakeRoom[] = []
    readonly options: unknown
    readonly name = `room${FakeRoom.instances.length + 1}`
    handlers = new Map<string, Handler[]>()
    connecting = Promise.resolve()
    remoteParticipants = new Map()
    metadata = ''
    state = 'connected'
    setAttributesGate: Promise<void> | undefined
    publishGate: Promise<void> | undefined
    localParticipant = {
      identity: 'me_device',
      permissions: { canPublish: true },
      attributes: {} as Record<string, string>,
      trackPublications: new Map<string, unknown>(),
      setAttributes: vi.fn(async (attributes: Record<string, string>) => {
        await this.setAttributesGate
        const index = await checkpoint('setAttributes')
        log.push(`${this.name}.setAttributes ${JSON.stringify(attributes)}`)
        Object.entries(attributes).forEach(([key, value]) => {
          if (value === '') delete this.localParticipant.attributes[key]
          else this.localParticipant.attributes[key] = value
        })
        this.emit(
          RoomEvent.ParticipantAttributesChanged,
          attributes,
          this.localParticipant
        )
        failLate('setAttributes', index)
      }),
      // LiveKitと同じく、公開している途中か公開したトラックは、重ねて公開しない
      publishTrack: vi.fn(async (track: FakeTrack): Promise<unknown> => {
        await this.publishing.get(track)
        const existing = Array.from(
          this.localParticipant.trackPublications.values()
        ).find(p => (p as { track: FakeTrack }).track === track)
        if (existing) return existing
        const publishing = this.publish(track)
        this.publishing.set(track, publishing)
        return publishing.finally(() => this.publishing.delete(track))
      }),
      // LiveKitと同じく、止めるときは通知の前に止める
      unpublishTrack: vi.fn(async (track: FakeTrack, stop?: boolean) => {
        if (!track.sid) return
        const publication = this.localParticipant.trackPublications.get(
          track.sid
        )
        if (!publication) return
        if (stop !== false) track.stop()
        this.localParticipant.trackPublications.delete(track.sid)
        log.push(`${this.name}.unpublish ${track.kind}`)
        this.emit(
          RoomEvent.LocalTrackUnpublished,
          publication,
          this.localParticipant
        )
        // LiveKitと同じく、外したあとのネゴシエーションで失敗しうる
        await checkpoint('unpublishTrack')
      }),
      publishData: vi.fn(async () => undefined)
    }
    private readonly publishing = new Map<FakeTrack, Promise<unknown>>()
    private async publish(track: FakeTrack) {
      await this.publishGate
      await checkpoint('publishTrack', track)
      track.sid = `TR_${++sidCounter}`
      const publication = {
        trackSid: track.sid,
        track,
        kind: track.kind,
        source: track.source
      }
      this.localParticipant.trackPublications.set(track.sid, publication)
      log.push(`${this.name}.publish ${track.kind}`)
      this.emit(
        RoomEvent.LocalTrackPublished,
        publication,
        this.localParticipant
      )
      return publication
    }
    constructor(options?: unknown) {
      this.options = options
      FakeRoom.instances.push(this)
    }
    on(event: string, handler: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
      return this
    }
    off(event: string, handler: Handler) {
      const handlers = this.handlers.get(event) ?? []
      this.handlers.set(
        event,
        handlers.filter(h => h !== handler)
      )
      return this
    }
    listenerCount(event: string) {
      return this.handlers.get(event)?.length ?? 0
    }
    emit(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.forEach(handler => handler(...args))
    }
    /**
     * 完全な再接続でLiveKitがするように、サーバーの参加者を作り直してから、
     * 止めずに外して同じトラックを公開し直す。自前でないマイクやカメラは取り直す
     */
    async republishAllTracks() {
      this.localParticipant.attributes = {}
      const tracks = Array.from(
        this.localParticipant.trackPublications.values(),
        p => (p as { track: FakeTrack }).track
      )
      for (const track of tracks) {
        await this.localParticipant.unpublishTrack(track, false)
      }
      for (const track of tracks) {
        const isScreenShare = track.source.startsWith('screen_share')
        if (!track.isUserProvided && !isScreenShare) {
          await track.restartTrack()
        }
        await this.localParticipant.publishTrack(track)
      }
    }
    isConnected = false
    async connect() {
      await this.connecting
      await checkpoint('connect')
      this.isConnected = true
      log.push(`${this.name}.connected`)
    }
    /** LiveKitと同じく、公開中のトラックを止めて外し、切断を知らせる */
    async disconnect() {
      // LiveKitは、退出を送ってから切断するので、送れないと何も止めずに終わる
      await checkpoint('disconnect')
      this.isConnected = false
      this.localParticipant.trackPublications.forEach(p =>
        (p as { track: FakeTrack }).track.stop()
      )
      this.localParticipant.trackPublications.clear()
      log.push(`${this.name}.disconnect`)
      this.state = 'disconnected'
      this.emit(RoomEvent.Disconnected)
    }
  }

  class FakeMixer {
    static instances: FakeMixer[] = []
    static failsToLoad = false
    endSound: Promise<void> | undefined
    played: string[] = []
    initializePromise = FakeMixer.failsToLoad
      ? Promise.reject(new Error('failed to load the sounds'))
      : Promise.resolve()
    readonly context: unknown
    constructor(context: unknown) {
      this.context = context
      FakeMixer.instances.push(this)
    }
    async playFileSource(key: string) {
      this.played.push(key)
      await checkpoint('playFileSource')
      if (key === 'qall_end') await this.endSound
    }
    setMasterVolume = vi.fn()
  }

  class FakeAudioContext {
    setSinkId() {
      return Promise.resolve()
    }
    static instances: FakeAudioContext[] = []
    /** 端末のレート */
    static deviceSampleRate = 48000
    readonly sampleRate: number
    static initialState = 'running'
    static onResume = async (_context: unknown): Promise<void> => undefined
    /** 受信した音声を鳴らし始めたら呼ばれる */
    static onOutput = (_context: unknown): void => undefined
    closed = false
    /** 受信した音声を鳴らすためのものなら、その音量 */
    readonly gains: { value: number }[] = []
    readonly destination = {}
    readonly currentTime = 0
    state = FakeAudioContext.initialState
    resume = vi.fn(() => {
      const resumed = FakeAudioContext.onResume(this)
      return resumed.then(() => {
        this.state = 'running'
      })
    })
    constructor(options?: AudioContextOptions) {
      this.sampleRate = options?.sampleRate ?? FakeAudioContext.deviceSampleRate
      FakeAudioContext.instances.push(this)
    }
    async close() {
      this.closed = true
    }
    createGain() {
      const gain = {
        value: 0,
        exponentialRampToValueAtTime: (value: number) => {
          gain.value = value
        }
      }
      this.gains.push(gain)
      return {
        context: this,
        gain,
        connect: (node: unknown) => {
          if (node !== this.destination) FakeAudioContext.onOutput(this)
        },
        disconnect: () => undefined
      }
    }
    createMediaStreamSource() {
      return { connect: () => undefined, disconnect: () => undefined }
    }
    createMediaStreamDestination() {
      return {
        stream: { getAudioTracks: () => [new FakeTrack('audio', 'microphone')] }
      }
    }
  }

  class FakeProcessor {
    static instances: FakeProcessor[] = []
    stopped = false
    constructor() {
      FakeProcessor.instances.push(this)
    }
    output?: FakeTrack
    startProcessing = vi.fn(async (_track: unknown, _options: unknown) => {
      await checkpoint('startProcessing')
      this.output = new FakeTrack('video', 'processed')
      return this.output
    })
    stopProcessing() {
      this.stopped = true
    }
  }

  return {
    log,
    faults,
    checkpoint,
    failLate,
    borrowed,
    FakeTrack,
    FakeRoom,
    FakeMixer,
    FakeAudioContext,
    FakeProcessor
  }
})

vi.mock('livekit-client', async importOriginal => {
  const actual = await importOriginal<typeof LiveKit>()
  return {
    ...actual,
    Room: fake.FakeRoom,
    // LiveKitと同じく、止めると元のトラックも止まる
    LocalAudioTrack: class extends fake.FakeTrack {
      readonly inner: unknown
      constructor(track: unknown, _constraints: unknown, userProvided = true) {
        super('audio')
        this.inner = track
        this.isUserProvided = userProvided
      }
      override stop() {
        super.stop()
        if (this.inner instanceof fake.FakeTrack) this.inner.stop()
      }
    },
    LocalVideoTrack: class extends fake.FakeTrack {
      readonly inner: unknown
      constructor(track: unknown) {
        super('video')
        this.inner = track
      }
      override stop() {
        super.stop()
        if (this.inner instanceof fake.FakeTrack) this.inner.stop()
      }
      override get mediaStreamTrack() {
        return this.inner instanceof fake.FakeTrack
          ? this.inner
          : super.mediaStreamTrack
      }
    },
    createLocalScreenTracks: vi.fn()
  }
})
vi.mock('@shiguredo/virtual-background', () => ({
  VirtualBackgroundProcessor: fake.FakeProcessor
}))
const requestOptions = vi.hoisted((): unknown[] => [])
vi.mock('/@/lib/apis', () => ({
  default: {
    getQallEndpoints: async (options: unknown) => {
      requestOptions.push(options)
      await fake.checkpoint('getQallEndpoints')
      return { data: { endpoint: 'wss://example' } }
    },
    getLiveKitToken: async (_: string, __: boolean, options: unknown) => {
      requestOptions.push(options)
      await fake.checkpoint('getLiveKitToken')
      return { data: { token: 'token' } }
    }
  }
}))
const worklet = vi.hoisted(() => ({
  supported: false,
  createRnnoiseNode: vi.fn(),
  createSpeexNode: vi.fn(),
  createNoiseGateNode: vi.fn()
}))
vi.mock('/@/lib/dom/browser', () => ({
  checkAudioWorkletSupport: () => worklet.supported
}))
vi.mock('/@/lib/webrtc/noiseSuppressorNodes', () => worklet)
vi.mock('/@/lib/qall/audio', async importOriginal => ({
  ...(await importOriginal<typeof QallAudio>()),
  applySinkId: vi.fn(async () => 'applied')
}))
vi.mock('/@/lib/qall/livekitLogger', () => ({
  configureLiveKitLogger: () => undefined
}))
vi.mock('/@/lib/webrtc/AudioStreamMixer', () => ({ default: fake.FakeMixer }))
vi.mock('/@/store/app/rtcSettings', async () => {
  const { ref } = await import('vue')
  const settings = {
    audioInputDeviceId: ref(''),
    audioOutputDeviceId: ref(''),
    noiseSuppression: ref('none'),
    noiseGateThreshold: ref(-100),
    masterVolume: ref(1)
  }
  return { useRtcSettings: () => settings }
})
const toast = vi.hoisted(() => ({
  addErrorToast: vi.fn(),
  addInfoToast: vi.fn(),
  addToast: vi.fn(),
  deleteToast: vi.fn()
}))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))

const { createLocalScreenTracks } = await import('livekit-client')
const { applySinkId } = await import('/@/lib/qall/audio')
const { useRtcSettings } = await import('/@/store/app/rtcSettings')
const rtcSettings = useRtcSettings()
const { addInfoToast } = toast
const { useLiveKitSDK } = await import('/@/composables/qall/useLiveKitSDK')
const sdk = useLiveKitSDK()

const getUserMedia = vi.fn()
const getDisplayMedia = vi.fn()

const microphone = () => {
  const track = new fake.FakeTrack('audio')
  return { getTracks: () => [track], getAudioTracks: () => [track] }
}

const screenOf = (track: InstanceType<typeof fake.FakeTrack>) => ({
  getTracks: () => [track],
  getVideoTracks: () => [track]
})

const at = <T>(items: T[], index: number) => {
  const item = items.at(index)
  if (!item) throw new Error(`item ${index} is not created`)
  return item
}
const room = (index: number) => at(fake.FakeRoom.instances, index)
/** 効果音のcontextは退出音のあとに閉じるので、分けて見る */
const microphoneContexts = () =>
  fake.FakeAudioContext.instances.filter(
    c =>
      c.gains.length === 0 &&
      !fake.FakeMixer.instances.some(m => m.context === c)
  )

/** 背景などに使うブラウザの機能。借りたものと返したものを数える */
const stubBrowserApis = () => {
  const { borrowed, checkpoint } = fake
  const listeners = new Map<unknown, object>()
  const videoSize = { width: 640, height: 360 }
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener) => {
    if (borrowed.has(listeners.get(listener))) return
    const added = {}
    listeners.set(listener, added)
    borrowed.set(added, `${type} listener`)
  })
  vi.spyOn(window, 'removeEventListener').mockImplementation((_, listener) => {
    borrowed.delete(listeners.get(listener))
  })
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => {
      await checkpoint('createImageBitmap')
      const bitmap = { close: () => borrowed.delete(bitmap) }
      borrowed.set(bitmap, 'ImageBitmap')
      return bitmap
    })
  )
  let urls = 0
  URL.createObjectURL = () => {
    const url = `blob:${++urls}`
    borrowed.set(url, 'object URL')
    return url
  }
  URL.revokeObjectURL = url => borrowed.delete(url)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue()
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue()
  const createElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const element = createElement(tag)
    if (tag === 'video') {
      Object.defineProperties(element, {
        videoWidth: { get: () => videoSize.width },
        videoHeight: { get: () => videoSize.height }
      })
      checkpoint('loadVideo').then(
        () => element.dispatchEvent(new Event('loadedmetadata')),
        () => element.dispatchEvent(new Event('error'))
      )
    }
    return element
  })
  return { videoSize }
}

const settle = () => new Promise(r => setTimeout(r, 0))
/** 次の画面共有で選ばれる映像と音声 */
const shareTracks = () => {
  const tracks = [
    new fake.FakeTrack('video', Track.Source.ScreenShare),
    new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
  ] as const
  vi.mocked(createLocalScreenTracks).mockResolvedValue(tracks as never)
  return tracks
}
const publishedTracks = () =>
  Array.from(
    room(0).localParticipant.trackPublications.values(),
    p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
  )
/** やり直しても公開できないようにする */
const failToPublish = () => {
  const { publishTrack } = room(0).localParticipant
  publishTrack
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce(new Error('timeout'))
}
/** 決めるまで、どの音の出力先も決まらないようにする */
const holdSinks = () => {
  const decided = defer<'applied'>()
  vi.mocked(applySinkId).mockImplementation(() => decided.promise)
  onTestFinished(() => {
    vi.mocked(applySinkId).mockImplementation(async () => 'applied')
  })
  return () => decided.resolve('applied')
}
/** 参加して、後から用意するマイクと効果音も待つ */
const join = async (name: string) => {
  await sdk.joinRoom(name)
  await settle()
}
/** 参加し終えている通話のチャンネル */
const joinedChannel = () =>
  sdk.session.value?.joined.value ? sdk.session.value.channelId : undefined

describe('useLiveKitSDK sessions', () => {
  beforeAll(() => {
    vi.stubGlobal('AudioContext', fake.FakeAudioContext)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        getUserMedia,
        getDisplayMedia,
        enumerateDevices: async () => []
      })
    })
  })

  beforeEach(() => {
    fake.FakeRoom.instances.length = 0
    fake.FakeMixer.instances.length = 0
    fake.FakeAudioContext.instances.length = 0
    fake.FakeProcessor.instances.length = 0
    fake.FakeTrack.instances.length = 0
    fake.borrowed.clear()
    fake.faults.target = undefined
    fake.faults.fired = false
    fake.faults.counts.clear()
    fake.log.length = 0
    vi.clearAllMocks()
    getUserMedia.mockReset()
    getUserMedia.mockImplementation(async () => microphone())
    worklet.supported = false
    rtcSettings.noiseSuppression.value = 'none'
    rtcSettings.noiseGateThreshold.value = -100
  })

  afterEach(async () => {
    await sdk.leaveRoom({ silent: true })
  })

  it('gives up joining when the server does not answer', async () => {
    requestOptions.length = 0

    await join('a')

    expect(requestOptions).toEqual([{ timeout: 10000 }, { timeout: 10000 }])
  })

  it('disconnects a room that finished connecting after the leave', async () => {
    const connecting = defer()
    const joining = sdk.joinRoom('channel')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    room(0).connecting = connecting.promise
    const connect = vi.spyOn(room(0), 'connect')
    await vi.waitFor(() => expect(connect).toHaveBeenCalled())

    await sdk.leaveRoom()
    expect(fake.log).toEqual(['room1.disconnect'])
    connecting.resolve()

    await joining
    expect(joinedChannel()).toBeUndefined()
    // 退出での切断は接続の前なので、接続し終えたあとにもう一度切る
    expect(fake.log).toEqual([
      'room1.disconnect',
      'room1.connected',
      'room1.disconnect'
    ])
  })

  it('leaves even if the disconnect fails', async () => {
    await join('a')
    fake.faults.target = { op: 'disconnect', index: 1, mode: 'reject' }

    await expect(sdk.leaveRoom()).resolves.toBeUndefined()

    expect(fake.faults.fired).toBe(true)
    expect(at(fake.FakeMixer.instances, 0).played).toContain('qall_end')
  })

  it('does not let an old leave touch the next call', async () => {
    await join('a')
    expect(joinedChannel()).toBe('a')
    const mixerA = at(fake.FakeMixer.instances, 0)
    const endSound = defer()
    mixerA.endSound = endSound.promise

    const leaving = sdk.leaveRoom()
    await join('b')
    expect(joinedChannel()).toBe('b')
    const roomB = room(1)
    const mixerB = at(fake.FakeMixer.instances, 1)
    const tracksOfB = new Map(sdk.tracksMap.value)
    expect(tracksOfB.size).toBeGreaterThan(0)

    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    endSound.resolve()
    await leaving

    expect(fake.log).not.toContain(`${roomB.name}.disconnect`)
    expect(sdk.tracksMap.value).toEqual(tracksOfB)
    expect(mixerB.played).not.toContain('qall_joined')
    const contextsOfB = fake.FakeAudioContext.instances.slice(-3)
    expect(contextsOfB.every(c => !c.closed)).toBe(true)
  })

  it('stays in the next call when the last room tells it was disconnected late', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    onTestFinished(() => sdk.qallMitt.off('disconnected', disconnected))
    await join('a')
    await sdk.leaveRoom()
    await join('b')

    room(0).emit(RoomEvent.Disconnected)

    expect(joinedChannel()).toBe('b')
    expect(disconnected).not.toHaveBeenCalled()
  })

  describe('the speakers', () => {
    const arrive = (index: number) => {
      const speaker = { identity: 'other_device', attributes: {} }
      room(index).remoteParticipants.set(speaker.identity, speaker)
      return speaker
    }
    const speak = (index: number, ...speakers: object[]) => {
      room(index).emit(RoomEvent.ActiveSpeakersChanged, speakers)
      return sdk.speakerIdentities.value
    }

    it('are the people in the call who are speaking', async () => {
      await join('a')
      const other = arrive(0)
      const { localParticipant } = room(0)
      expect(speak(0, localParticipant, other)).toEqual([
        localParticipant,
        other
      ])
      expect(speak(0, other)).toEqual([other])
      expect(speak(0)).toEqual([])
    })

    it('are not carried over to the next call', async () => {
      await join('a')
      const other = arrive(0)
      expect(speak(0, other)).toHaveLength(1)

      await sdk.leaveRoom()
      await join('b')

      expect(speak(0, other)).toEqual([])
    })

    it('are not kept through a full reconnect', async () => {
      await join('a')
      const before = arrive(0)
      speak(0, before)

      room(0).remoteParticipants.clear()
      room(0).emit(RoomEvent.ParticipantDisconnected, before)
      const after = arrive(0)
      room(0).emit(RoomEvent.ParticipantConnected, after)
      room(0).emit(RoomEvent.Reconnected)
      expect(sdk.speakerIdentities.value).toEqual([])

      // LiveKitは、再接続の前に話していた人も一覧に残し続ける
      expect(speak(0, before, room(0).localParticipant)).toEqual([
        room(0).localParticipant
      ])
      expect(speak(0, after)).toEqual([after])
    })
  })

  it('joins even if the sound effects cannot be loaded', async () => {
    fake.FakeMixer.failsToLoad = true
    try {
      await join('a')
      expect(joinedChannel()).toBe('a')
    } finally {
      fake.FakeMixer.failsToLoad = false
    }
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('sends nothing about a pairing when a share without sound ends', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([video] as never)
    await sdk.addScreenShareTrack()

    video.end()
    await settle()

    expect(sdk.isScreenSharing.value).toBe(false)
    expect(room(0).localParticipant.setAttributes).not.toHaveBeenCalled()
  })

  it('stops the screen share audio when the browser ends the video', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''

    // ブラウザの「共有を停止」では、LiveKitが映像だけ止めて取り下げる
    await localParticipant.unpublishTrack(video)

    expect(audio.stopped).toBe(true)
    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.has(audio.sid ?? '')).toBe(
        false
      )
    )
    await vi.waitFor(() =>
      expect(localParticipant.attributes[videoSid]).toBeUndefined()
    )
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it.each([
    ['fails', true],
    ['finishes', false]
  ])(
    'stops a camera being published right away, even if the publish %s later',
    async (_, fails) => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementation(async track => {
        await publishing.promise
        if (fails || !publish) throw new Error('publish failed')
        return await publish(track)
      })
      const starting = sdk.addCameraTrack(undefined, 'blur')
      await vi.waitFor(() =>
        expect(
          localParticipant.publishTrack.mock.calls.some(
            ([track]) => track.source === 'camera'
          )
        ).toBe(true)
      )

      await sdk.stopCamera()
      // 公開の結果を待たずに、手元のカメラは止まる
      expect(cameraTrack.stopped).toBe(true)
      expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
      publishing.resolve()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraOn.value).toBe(false)
      expect(localParticipant.trackPublications.size).toBe(1)
      // 自分で止めたので、公開が失敗しても知らせない
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it('stops the screen share audio even if withdrawing it fails', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()

    // 映像の取り下げの中で、音声を取り下げる
    fake.faults.target = { op: 'unpublishTrack', index: 1, mode: 'reject' }
    await room(0).localParticipant.unpublishTrack(video)
    await settle()

    expect(fake.faults.fired).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('switches to another microphone when the used one is unplugged', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    await join('a')
    const published = room(0).localParticipant.publishTrack.mock.calls.length

    at(first.getAudioTracks(), 0).end()

    await vi.waitFor(() =>
      expect(addInfoToast).toHaveBeenCalledWith(
        'マイクが外れたため、使えるマイクにつなぎ直しました'
      )
    )
    // 同じトラックで送り続けるので、公開し直さない
    expect(room(0).localParticipant.publishTrack).toHaveBeenCalledTimes(
      published
    )
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)

    await sdk.leaveRoom({ silent: true })
    expect(at(second.getAudioTracks(), 0).stopped).toBe(true)
  })

  describe('when the microphone settings are changed during the call', () => {
    const suppressorNode = { connect: vi.fn() }
    const gate = { connect: vi.fn() }
    const joinWithSettings = async (joining: () => Promise<unknown>) => {
      worklet.supported = true
      worklet.createRnnoiseNode.mockResolvedValue(suppressorNode)
      worklet.createNoiseGateNode.mockResolvedValue(gate)
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      rtcSettings.noiseSuppression.value = 'rnnoise'
      rtcSettings.noiseGateThreshold.value = -50
      await joining()
      rtcSettings.audioInputDeviceId.value = 'mic-b'
      rtcSettings.noiseSuppression.value = 'browser'
      rtcSettings.noiseGateThreshold.value = -10
      getUserMedia.mockClear()
      worklet.createNoiseGateNode.mockClear()
    }
    const requested = () =>
      getUserMedia.mock.calls.map(([{ audio }]) => [
        audio.deviceId,
        audio.noiseSuppression
      ])
    afterEach(() => {
      rtcSettings.audioInputDeviceId.value = ''
    })

    it('replaces an unplugged microphone with the settings of the join', async () => {
      const first = microphone()
      getUserMedia.mockResolvedValueOnce(first)
      await joinWithSettings(() => join('a'))

      at(first.getAudioTracks(), 0).end()

      await vi.waitFor(() => expect(addInfoToast).toHaveBeenCalledTimes(1))
      expect(requested()).toEqual([[{ exact: 'mic-a' }, false]])
    })

    it('prepares a cancelled microphone again with the settings of the join', async () => {
      getUserMedia.mockImplementationOnce(
        async () => new Promise(() => undefined)
      )
      await joinWithSettings(() => join('a'))
      await sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(false)

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(true)
      expect(requested()).toEqual([[{ exact: 'mic-a' }, false]])
      expect(worklet.createNoiseGateNode).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        -50
      )
    })

    it('uses the changed settings in the next call', async () => {
      await joinWithSettings(() => join('a'))
      await join('b')

      expect(requested()).toEqual([[{ exact: 'mic-b' }, true]])
      expect(worklet.createNoiseGateNode).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        -10
      )
    })
  })

  it('shows the microphone as off when no other microphone is left', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
    await join('a')

    at(first.getAudioTracks(), 0).end()

    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    expect(toast.addErrorToast).toHaveBeenCalledWith(
      'マイクが使えなくなりました。マイクを確認してください'
    )
  })

  it('reports a lost microphone even if muting fails', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
    await join('a')
    const [published] =
      room(0).localParticipant.publishTrack.mock.calls[0] ?? []
    published?.mute.mockRejectedValueOnce(new Error('failed to mute'))

    at(first.getAudioTracks(), 0).end()
    await settle()

    expect(published?.mute).toHaveBeenCalled()
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'マイクが使えなくなりました。マイクを確認してください'
    )
  })

  it('stops a microphone it could not connect', async () => {
    const acquired = microphone()
    getUserMedia.mockResolvedValueOnce(acquired)
    vi.spyOn(
      fake.FakeAudioContext.prototype,
      'createMediaStreamSource'
    ).mockImplementationOnce(() => {
      throw new DOMException('', 'InvalidStateError')
    })
    await join('a')

    expect(at(acquired.getAudioTracks(), 0).stopped).toBe(true)
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'マイクの共有に失敗しました'
    )
  })

  it('connects a microphone again when unmuting after every microphone was unplugged', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
      .mockResolvedValueOnce(second)
    await join('a')
    const published = room(0).localParticipant.publishTrack.mock.calls.length
    at(first.getAudioTracks(), 0).end()
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    // 同じトラックで送るので、公開し直さない
    expect(room(0).localParticipant.publishTrack).toHaveBeenCalledTimes(
      published
    )
  })

  it('keeps the microphone off when no microphone is found on unmuting', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValue(new DOMException('', 'NotFoundError'))
    await join('a')
    at(first.getAudioTracks(), 0).end()
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }

    await sdk.toggleMicTrack()

    expect(micPublication.track.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenLastCalledWith(
      'マイクが使えません。マイクを確認してください'
    )
  })

  describe('when a microphone is found again after every one was unplugged', () => {
    type Stream = ReturnType<typeof microphone>
    /** マイクをすべて外してオフになった後、ボタンを押すたびに答えを待たせる */
    const loseMicrophones = async () => {
      const first = microphone()
      const notFound = new DOMException('', 'NotFoundError')
      getUserMedia.mockResolvedValueOnce(first).mockRejectedValueOnce(notFound)
      // 選んだマイクがなければ、既定のマイクも探す
      if (rtcSettings.audioInputDeviceId.value) {
        getUserMedia.mockRejectedValueOnce(notFound)
      }
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
      vi.clearAllMocks()
      const answers: Deferred<Stream>[] = []
      getUserMedia.mockImplementation(() => {
        const answer = defer<Stream>()
        answers.push(answer)
        return answer.promise
      })
      return answers
    }

    it('unmutes only after it is published again when a reconnect came meanwhile', async () => {
      const answers = await loseMicrophones()
      const { localParticipant } = room(0)
      const [track] = publishedTracks()
      if (!track) throw new Error('The microphone is not published')
      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(1))

      // 公開し直す間にミュートを解除すると、前のSIDの解除として送られ、相手にはミュートのまま残る
      await localParticipant.unpublishTrack(track, false)
      const publish = localParticipant.publishTrack.getMockImplementation()
      const republishing = defer()
      localParticipant.publishTrack.mockImplementationOnce(async t => {
        await republishing.promise
        return publish?.(t) as never
      })
      at(answers, 0).resolve(microphone())
      await settle()
      expect(track.unmute).not.toHaveBeenCalled()

      republishing.resolve()
      await unmuting
      expect(publishedTracks()).toEqual([track])
      expect(sdk.isMicOn.value).toBe(true)
    })

    it('shows that it is being prepared, and lets the button cancel it', async () => {
      const answers = await loseMicrophones()

      const unmuting = sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(true)
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      await sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(false)
      at(answers, 0).resolve(microphone())
      await unmuting

      expect(answers).toHaveLength(1)
      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('stays muted when an earlier unmute ends after muting', async () => {
      const answers = await loseMicrophones()
      const cancelled = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      await sdk.toggleMicTrack()
      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(2))
      at(answers, 1).resolve(microphone())
      await unmuting
      expect(sdk.isMicOn.value).toBe(true)
      await sdk.toggleMicTrack()
      expect(sdk.isMicOn.value).toBe(false)

      at(answers, 0).resolve(microphone())
      await cancelled

      expect(sdk.isMicOn.value).toBe(false)
      expect(sdk.isMicStarting.value).toBe(false)
    })

    it('does not open a microphone when cancelled while it is published again', async () => {
      const answers = await loseMicrophones()
      const { localParticipant } = room(0)
      const { track: micTrack } = Array.from(
        localParticipant.trackPublications.values()
      )[0] as { track: InstanceType<typeof fake.FakeTrack> }
      await localParticipant.unpublishTrack(micTrack, false)
      const publishing = defer()
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })

      const unmuting = sdk.toggleMicTrack()
      await sdk.toggleMicTrack()
      publishing.resolve()
      await unmuting

      expect(answers).toHaveLength(0)
      expect(sdk.isMicOn.value).toBe(false)
    })

    it('tells about the default microphone when it is used, not when unmuting was cancelled', async () => {
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      onTestFinished(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const first = microphone()
      const missing = new DOMException('', 'OverconstrainedError')
      const found = defer<Stream>()
      getUserMedia
        .mockResolvedValueOnce(first)
        .mockRejectedValueOnce(missing)
        .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        .mockRejectedValueOnce(missing)
        .mockReturnValueOnce(found.promise)
        .mockRejectedValueOnce(missing)
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(5))
      await sdk.toggleMicTrack()
      const unused = microphone()
      found.resolve(unused)
      await unmuting
      expect(sdk.isMicOn.value).toBe(false)
      expect(at(unused.getAudioTracks(), 0).stopped).toBe(true)
      expect(addInfoToast).not.toHaveBeenCalled()

      await sdk.toggleMicTrack()
      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast).toHaveBeenCalledExactlyOnceWith(
        '設定されたマイクが見つからないため、既定のマイクを使用します'
      )
    })

    describe('when the chosen microphone is plugged in again meanwhile', () => {
      const chosen = microphone
      const missing = new DOMException('', 'OverconstrainedError')
      beforeEach(() => {
        rtcSettings.audioInputDeviceId.value = 'mic-a'
      })
      afterEach(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const isStopped = (stream: Stream) =>
        at(stream.getAudioTracks(), 0).stopped

      it.each([
        ['before', true],
        ['after', false]
      ])(
        'uses it even if the default one of a cancelled unmute comes %s it',
        async (_, isDefaultFirst) => {
          const answers = await loseMicrophones()
          getUserMedia.mockRejectedValueOnce(missing)
          const cancelled = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(answers).toHaveLength(1))
          await sdk.toggleMicTrack()
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(answers).toHaveLength(2))

          const [byDefault, byChoice] = [microphone(), chosen()]
          const answer = async (index: number, stream: Stream) => {
            at(answers, index).resolve(stream)
            await new Promise(r => setTimeout(r, 0))
          }
          if (isDefaultFirst) await answer(0, byDefault)
          await answer(1, byChoice)
          if (!isDefaultFirst) await answer(0, byDefault)
          await Promise.all([cancelled, unmuting])

          expect(sdk.isMicOn.value).toBe(true)
          expect([isStopped(byDefault), isStopped(byChoice)]).toEqual([
            true,
            false
          ])
          expect(addInfoToast).not.toHaveBeenCalled()
        }
      )

      it.each([
        ['before', true],
        ['after', false]
      ])(
        'uses it even if the default one taken in the background comes %s it',
        async (_, isDefaultFirst) => {
          const first = microphone()
          const [byDefault, byChoice] = [microphone(), chosen()]
          const [defaultAnswer, choiceAnswer] = [
            defer<Stream>(),
            defer<Stream>()
          ]
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(defaultAnswer.promise)
            .mockReturnValueOnce(choiceAnswer.promise)
          await join('a')
          await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))

          const answer = async (deferred: Deferred<Stream>, stream: Stream) => {
            deferred.resolve(stream)
            await new Promise(r => setTimeout(r, 0))
          }
          if (isDefaultFirst) await answer(defaultAnswer, byDefault)
          await answer(choiceAnswer, byChoice)
          if (!isDefaultFirst) await answer(defaultAnswer, byDefault)
          await unmuting

          expect(sdk.isMicOn.value).toBe(true)
          expect([isStopped(byDefault), isStopped(byChoice)]).toEqual([
            true,
            false
          ])
        }
      )

      it.each([
        ['on', false],
        ['muted', true]
      ])(
        'tells nothing about a failure in the background of a %s microphone when unmuting works',
        async (_, isMuted) => {
          const first = microphone()
          const defaultAnswer = defer<Stream>()
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(defaultAnswer.promise)
          await join('a')
          if (isMuted) await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const choiceAnswer = defer<Stream>()
          getUserMedia.mockReturnValueOnce(choiceAnswer.promise)
          if (!isMuted) await sdk.toggleMicTrack()
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))

          defaultAnswer.resolve(
            Promise.reject(new DOMException('', 'NotFoundError')) as never
          )
          await new Promise(r => setTimeout(r, 0))
          choiceAnswer.resolve(chosen())
          await unmuting

          expect(sdk.isMicOn.value).toBe(true)
          expect(toast.addErrorToast).not.toHaveBeenCalled()
        }
      )

      it('keeps the one taken in the background when unmuting finds no other', async () => {
        const first = microphone()
        const byDefault = microphone()
        const defaultAnswer = defer<Stream>()
        const choiceAnswer = defer<Stream>()
        getUserMedia
          .mockResolvedValueOnce(first)
          .mockRejectedValueOnce(missing)
          .mockReturnValueOnce(defaultAnswer.promise)
          .mockReturnValueOnce(choiceAnswer.promise)
          .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        await join('a')
        await sdk.toggleMicTrack()
        at(first.getAudioTracks(), 0).end()
        await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
        const unmuting = sdk.toggleMicTrack()
        await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
        defaultAnswer.resolve(byDefault)
        await new Promise(r => setTimeout(r, 0))
        choiceAnswer.resolve(Promise.reject(missing) as never)
        await unmuting

        expect(sdk.isMicOn.value).toBe(true)
        expect(isStopped(byDefault)).toBe(false)
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      })

      it.each([
        ['turns on with another one', true],
        ['stays off without another one', false]
      ])(
        '%s when the one taken in the background is unplugged too',
        async (_, hasAnother) => {
          const notFound = new DOMException('', 'NotFoundError')
          const first = microphone()
          const byDefault = microphone()
          const [inBackground, unmute, againInBackground, again] = [
            defer<Stream>(),
            defer<Stream>(),
            defer<Stream>(),
            defer<Stream>()
          ]
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(inBackground.promise)
            .mockReturnValueOnce(unmute.promise)
            .mockReturnValueOnce(againInBackground.promise)
            .mockRejectedValueOnce(notFound)
            .mockReturnValueOnce(again.promise)
            .mockRejectedValue(notFound)
          await join('a')
          await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
          inBackground.resolve(byDefault)
          await new Promise(r => setTimeout(r, 0))
          at(byDefault.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(5))
          unmute.resolve(Promise.reject(missing) as never)
          await new Promise(r => setTimeout(r, 0))
          expect([sdk.isMicOn.value, sdk.isMicStarting.value]).toEqual([
            false,
            true
          ])

          againInBackground.resolve(Promise.reject(missing) as never)
          again.resolve(
            hasAnother ? microphone() : (Promise.reject(missing) as never)
          )
          await unmuting

          expect([sdk.isMicOn.value, sdk.isMicStarting.value]).toEqual([
            hasAnother,
            false
          ])
          expect(toast.addErrorToast).toHaveBeenCalledTimes(hasAnother ? 0 : 1)
        }
      )
    })

    it('tells that the default microphone is used in place of the chosen one', async () => {
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      onTestFinished(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const first = microphone()
      const missing = new DOMException('', 'OverconstrainedError')
      getUserMedia
        .mockResolvedValueOnce(first)
        .mockRejectedValueOnce(missing)
        .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        .mockRejectedValueOnce(missing)
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast).toHaveBeenCalledExactlyOnceWith(
        '設定されたマイクが見つからないため、既定のマイクを使用します'
      )
    })

    it('tells that the microphone is not allowed anymore', async () => {
      await loseMicrophones()
      getUserMedia.mockRejectedValueOnce(
        new DOMException('', 'NotAllowedError')
      )

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      )
    })
  })

  it('shows the microphone as being prepared until another one replaces the unplugged one', async () => {
    const first = microphone()
    const answer = defer<ReturnType<typeof microphone>>()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(answer.promise)
    await join('a')

    at(first.getAudioTracks(), 0).end()
    expect(sdk.isMicStarting.value).toBe(true)
    // 待っている間にミュートしたら、つながってもオンに戻さない
    await sdk.toggleMicTrack()
    expect(sdk.isMicStarting.value).toBe(false)
    answer.resolve(microphone())
    await settle()

    expect(sdk.isMicOn.value).toBe(false)
  })

  it('is still preparing a microphone unplugged while it was being published', async () => {
    const first = microphone()
    const answer = defer<ReturnType<typeof microphone>>()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(answer.promise)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    await joining
    await settle()

    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(true)
    answer.resolve(microphone())
    await settle()
    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it('unmutes a microphone unplugged while it was published again only once another is found', async () => {
    const first = microphone()
    const answers: Deferred<ReturnType<typeof microphone>>[] = []
    getUserMedia.mockResolvedValueOnce(first).mockImplementation(() => {
      const answer = defer<ReturnType<typeof microphone>>()
      answers.push(answer)
      return answer.promise
    })
    await join('a')
    const { localParticipant } = room(0)
    const { track: micTrack } = Array.from(
      localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    const unmuting = sdk.toggleMicTrack()
    await settle()
    expect(sdk.isMicOn.value).toBe(false)
    expect(sdk.isMicStarting.value).toBe(true)

    answers.forEach(answer => answer.resolve(microphone()))
    await unmuting
    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it.each([
    [
      'NotAllowedError',
      'マイクの使用が許可されていません。ブラウザの設定を確認してください'
    ],
    ['NotFoundError', 'マイクが見つかりません。マイクの接続を確認してください'],
    ['NotReadableError', 'マイクの共有に失敗しました']
  ])('tells why the microphone cannot be used (%s)', async (name, message) => {
    getUserMedia.mockRejectedValue(new DOMException('', name))

    await join('a')

    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(message)
  })

  it.each([
    ['microphone', () => sdk.toggleMicTrack()],
    ['camera', () => sdk.addCameraTrack()],
    ['screen', () => sdk.addScreenShareTrack()]
  ])(
    'does not start the %s without the permission to speak',
    async (_, start) => {
      const joining = sdk.joinRoom('a')
      room(0).localParticipant.permissions.canPublish = false
      await joining
      await settle()
      expect(getUserMedia).not.toHaveBeenCalled()

      await start()

      expect(getUserMedia).not.toHaveBeenCalled()
      expect(createLocalScreenTracks).not.toHaveBeenCalled()
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '権限がありません'
      )
    }
  )

  it.each([
    ['camera', () => sdk.addCameraTrack(), getUserMedia],
    [
      'screen share',
      () => sdk.addScreenShareTrack(),
      vi.mocked(createLocalScreenTracks)
    ]
  ])('starts one %s at a time', async (_, start, request) => {
    await join('a')
    request.mockClear()
    request.mockReturnValueOnce(new Promise(() => undefined) as never)
    void start()

    await expect(start()).resolves.toBe(false)

    expect(request).toHaveBeenCalledTimes(1)
  })

  it('stays silent when the screen to share is not chosen', async () => {
    await join('a')
    vi.mocked(createLocalScreenTracks).mockRejectedValueOnce(
      new DOMException('Permission denied', 'NotAllowedError')
    )

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(sdk.isScreenShareStarting.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('tells when the system does not allow capturing the screen', async () => {
    await join('a')
    vi.mocked(createLocalScreenTracks).mockRejectedValueOnce(
      new DOMException('Permission denied by system', 'NotAllowedError')
    )

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'スクリーン共有に失敗しました'
    )
  })

  it('stops the camera whose background processing broke', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })
    await sdk.addCameraTrack(undefined, 'blur')
    expect(sdk.isCameraOn.value).toBe(true)

    at(fake.FakeProcessor.instances, 0).output?.end()

    await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
    expect(camera.stopped).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      '背景を加工できなくなったため、カメラを止めました'
    )
  })

  it('applies the master volume to the sounds', async () => {
    await join('a')
    onTestFinished(() => {
      rtcSettings.masterVolume.value = 1
    })

    rtcSettings.masterVolume.value = 0.3
    await settle()

    expect(
      at(fake.FakeMixer.instances, 0).setMasterVolume
    ).toHaveBeenCalledExactlyOnceWith(0.3)
  })

  it.each(['original', 'blur'] as const)(
    'stops a camera that is unplugged (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      await sdk.addCameraTrack(undefined, background)
      expect(sdk.isCameraOn.value).toBe(true)

      cameraTrack.end()

      await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)
      expect(
        Array.from(room(0).localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledWith(
        'カメラが使えなくなったため、カメラを止めました'
      )
    }
  )

  it('switches a microphone unplugged while it was being published', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    await joining
    expect(joinedChannel()).toBe('a')

    await vi.waitFor(() =>
      expect(addInfoToast).toHaveBeenCalledWith(
        'マイクが外れたため、使えるマイクにつなぎ直しました'
      )
    )
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it.each(['original', 'blur'] as const)(
    'stops a camera unplugged while it was being published (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        cameraTrack.end()
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })

      await expect(sdk.addCameraTrack(undefined, background)).resolves.toBe(
        false
      )

      expect(sdk.isCameraOn.value).toBe(false)
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledWith(
        'カメラが使えなくなったため、カメラを止めました'
      )
    }
  )

  it.each(['original', 'blur'] as const)(
    'does not wait for the publication of a camera that is unplugged (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })
      const starting = sdk.addCameraTrack(undefined, background)
      await vi.waitFor(() =>
        expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
      )
      cameraTrack.end()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)

      publishing.resolve()
      await settle()
      expect(sdk.isCameraOn.value).toBe(false)
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['カメラが使えなくなったため、カメラを止めました']
      ])
    }
  )

  it('stays in the call while the page is only asked to leave', async () => {
    await join('a')

    // ファイルのダウンロードや、離れる確認のキャンセルでは、ページに残る
    expect(room(0).options).toMatchObject({ disconnectOnPageLeave: false })
    window.dispatchEvent(new Event('beforeunload'))
    await settle()
    expect(room(0).isConnected).toBe(true)
    expect(sdk.isMicOn.value).toBe(true)

    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    window.dispatchEvent(new Event('pagehide'))
    await settle()
    expect(room(0).isConnected).toBe(false)
    expect(sdk.isMicOn.value).toBe(false)
    expect(disconnected).toHaveBeenCalledOnce()
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('leaves the call when the server disconnects it', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    await join('a')
    const microphoneTracks = fake.FakeTrack.instances.filter(
      t => t.kind === 'audio'
    )

    room(0).emit(RoomEvent.Disconnected)

    expect(disconnected).toHaveBeenCalledOnce()
    await vi.waitFor(() =>
      expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    )
    expect(microphoneTracks.every(t => t.stopped)).toBe(true)
    expect(sdk.isMicOn.value).toBe(false)
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('closes everything when the join fails', async () => {
    fake.faults.target = { op: 'connect', index: 1, mode: 'reject' }
    await expect(sdk.joinRoom('a')).rejects.toThrow('injected')

    expect(fake.FakeAudioContext.instances.length).toBeGreaterThan(0)
    expect(fake.FakeAudioContext.instances.every(c => c.closed)).toBe(true)
    await expect(sdk.addCameraTrack()).resolves.toBe(false)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('plays the voices at the master volume', async () => {
    onTestFinished(() => {
      rtcSettings.masterVolume.value = 1
    })
    rtcSettings.masterVolume.value = 0.25
    await settle()
    await join('a')
    const { gains } = at(fake.FakeAudioContext.instances, 0)
    expect(gains).toEqual([expect.objectContaining({ value: 0.5 })])

    rtcSettings.masterVolume.value = 0.5
    await settle()
    expect(gains).toEqual([expect.objectContaining({ value: 1 })])
  })

  it('fails a join that was disconnected before it finished', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    vi.spyOn(room(0), 'connect').mockImplementationOnce(async () => {
      room(0).state = 'disconnected'
      room(0).emit(RoomEvent.Disconnected)
    })

    await expect(joining).rejects.toThrow('Disconnected while joining')
    // 参加の失敗として知らせるので、切断としては知らせない
    expect(disconnected).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('does not use a microphone allowed after the call was disconnected', async () => {
    const permission = defer<ReturnType<typeof microphone>>()
    getUserMedia.mockImplementationOnce(() => permission.promise)
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    await join('a')

    room(0).state = 'disconnected'
    room(0).emit(RoomEvent.Disconnected)

    expect(disconnected).toHaveBeenCalledOnce()
    const late = microphone()
    permission.resolve(late)
    await vi.waitFor(() =>
      expect(at(late.getAudioTracks(), 0).stopped).toBe(true)
    )
    expect(room(0).localParticipant.publishTrack).not.toHaveBeenCalled()
    await join('a')
    expect(joinedChannel()).toBe('a')
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('can mute and leave while the sounds are not ready', async () => {
    const decideSinks = holdSinks()
    await join('a')
    expect(joinedChannel()).toBe('a')
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.FakeMixer.instances).toHaveLength(0)

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(false)
    await sdk.leaveRoom()
    expect(fake.log).toContain('room1.disconnect')

    decideSinks()
    await settle()
    expect(fake.FakeMixer.instances).toHaveLength(0)
  })

  it('plays the sounds while the microphone permission is not answered', async () => {
    getUserMedia.mockImplementation(() => new Promise(() => undefined))
    await join('a')
    expect(sdk.isMicStarting.value).toBe(true)
    const mixer = at(fake.FakeMixer.instances, 0)
    expect(mixer.played).toEqual(['qall_start'])

    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    expect(mixer.played).toEqual(['qall_start', 'qall_joined'])

    // 取り消してまたオンにしても、効果音を用意し直さない
    await sdk.toggleMicTrack()
    void sdk.toggleMicTrack()
    await settle()
    expect(fake.FakeMixer.instances).toHaveLength(1)

    await sdk.leaveRoom()
    expect(mixer.played).toEqual(['qall_start', 'qall_joined', 'qall_end'])
  })

  describe('when the browser holds the sounds back', () => {
    /** 操作の直後かマイクを使っている間しか、contextを動かせないようにする */
    const holdSounds = () => {
      let isAllowed = false
      const waiting: [unknown, () => void][] = []
      fake.FakeAudioContext.onResume = async context => {
        if (!isAllowed) {
          return new Promise(resolve => waiting.push([context, resolve]))
        }
        waiting.forEach(([c, resolve]) => c === context && resolve())
      }
      return () => {
        isAllowed = true
      }
    }

    const { initialState, onResume } = fake.FakeAudioContext
    beforeEach(() => {
      fake.FakeAudioContext.initialState = 'suspended'
    })
    afterEach(() => {
      Object.assign(fake.FakeAudioContext, { initialState, onResume })
    })

    it('plays the start sound once the microphone is ready', async () => {
      const allow = holdSounds()
      const answer = defer()
      getUserMedia.mockImplementation(async () => {
        await answer.promise
        allow()
        return microphone()
      })
      await join('a')
      const mixer = at(fake.FakeMixer.instances, 0)
      expect(mixer.played).toEqual([])

      answer.resolve()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(true))
      await settle()
      expect(mixer.played).toEqual(['qall_start'])
    })

    it('lets a click play them while the permission is not answered', async () => {
      const allow = holdSounds()
      getUserMedia.mockImplementation(() => new Promise(() => undefined))
      await join('a')
      const mixer = at(fake.FakeMixer.instances, 0)
      expect(mixer.played).toEqual([])

      allow()
      document.dispatchEvent(new Event('pointerup'))
      await settle()
      expect(mixer.played).toEqual(['qall_start'])
    })

    it('does not wake them up after leaving', async () => {
      holdSounds()
      await join('a')
      await sdk.leaveRoom()
      const context = at(fake.FakeMixer.instances, 0).context as InstanceType<
        typeof fake.FakeAudioContext
      >
      const { resume } = context
      const before = vi.mocked(resume).mock.calls.length
      document.dispatchEvent(new Event('pointerup'))
      expect(resume).toHaveBeenCalledTimes(before)
    })
  })

  it('joins before the microphone is published', async () => {
    const publishing = defer()
    const joining = sdk.joinRoom('a')
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    await joining
    expect(joinedChannel()).toBe('a')
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalled()
    )
    expect(sdk.isMicStarting.value).toBe(true)
    const [track] = localParticipant.publishTrack.mock.calls[0] ?? []

    // 公開を待つ間に押したら、届く前に止める
    await sdk.toggleMicTrack()
    expect(track?.stopped).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)

    publishing.resolve()
    await settle()
    expect(localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('uses the microphone with the browser suppression if the suppressor cannot be loaded', async () => {
    worklet.supported = true
    rtcSettings.noiseSuppression.value = 'rnnoise'
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createRnnoiseNode.mockRejectedValue(new Error('offline'))
    const gate = { connect: vi.fn() }
    worklet.createNoiseGateNode.mockResolvedValue(gate)
    const raw = new fake.FakeTrack('audio')
    getUserMedia.mockResolvedValue({
      getTracks: () => [raw],
      getAudioTracks: () => [raw]
    })

    await join('a')

    expect(sdk.isMicOn.value).toBe(true)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(gate.connect).toHaveBeenCalled()
    expect(addInfoToast).toHaveBeenCalledTimes(1)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it.each([
    ['rnnoise', 48000],
    ['speex', 44100]
  ] as const)(
    'runs %s at a rate it supports',
    async (suppressor, sampleRate) => {
      fake.FakeAudioContext.deviceSampleRate = 44100
      onTestFinished(() => {
        fake.FakeAudioContext.deviceSampleRate = 48000
      })
      worklet.supported = true
      rtcSettings.noiseSuppression.value = suppressor
      const node = { connect: vi.fn() }
      worklet.createRnnoiseNode.mockResolvedValue(node)
      worklet.createSpeexNode.mockResolvedValue(node)

      await join('a')

      const [context] = [
        ...worklet.createRnnoiseNode.mock.calls,
        ...worklet.createSpeexNode.mock.calls
      ].flat()
      expect(context).toMatchObject({ sampleRate, closed: false })
      expect(microphoneContexts().filter(c => !c.closed)).toEqual([context])
      expect(sdk.isMicOn.value).toBe(true)
    }
  )

  it('does not wait forever for the processing of the microphone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    worklet.supported = true
    rtcSettings.noiseSuppression.value = 'rnnoise'
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createRnnoiseNode.mockReturnValue(new Promise(() => undefined))
    worklet.createNoiseGateNode.mockReturnValue(new Promise(() => undefined))
    await sdk.joinRoom('a')
    expect(sdk.isMicStarting.value).toBe(true)

    await vi.advanceTimersByTimeAsync(5000)

    expect(sdk.isMicOn.value).toBe(true)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(addInfoToast.mock.calls).toEqual([
      ['ノイズ抑制を使えなかったため、ブラウザのノイズ抑制を使います'],
      ['ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います']
    ])
  })

  it('asks the browser to suppress noise where the suppressor cannot run', async () => {
    rtcSettings.noiseSuppression.value = 'speex'

    await join('a')

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(worklet.createSpeexNode).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(true)
    expect(addInfoToast.mock.calls).toEqual([
      ['ノイズ抑制を使えなかったため、ブラウザのノイズ抑制を使います']
    ])
  })

  it.each([
    [
      -50,
      [['ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います']]
    ],
    [-100, []]
  ])(
    'tells the user if a noise gate of %s dB cannot run here',
    async (threshold, notices) => {
      rtcSettings.noiseGateThreshold.value = threshold

      await join('a')

      expect(worklet.createNoiseGateNode).not.toHaveBeenCalled()
      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast.mock.calls).toEqual(notices)
    }
  )

  it('uses the microphone without the noise gate if it cannot be loaded', async () => {
    worklet.supported = true
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createNoiseGateNode.mockRejectedValue(new Error('offline'))

    await join('a')

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: false })
    })
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
    const notice =
      'ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います'
    expect(addInfoToast.mock.calls).toEqual([[notice]])

    // 同じ通話でマイクを用意し直しても、もう知らせない
    const { localParticipant } = room(0)
    const [publication] = localParticipant.trackPublications.values()
    await localParticipant.unpublishTrack(
      (publication as { track: InstanceType<typeof fake.FakeTrack> }).track
    )
    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
    expect(worklet.createNoiseGateNode).toHaveBeenCalledTimes(2)
    expect(addInfoToast.mock.calls).toEqual([[notice]])

    await join('b')
    expect(addInfoToast.mock.calls).toEqual([[notice], [notice]])
  })

  it('ends a camera start whose background video is still loading when leaving', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    const screenTrack = new fake.FakeTrack('video', 'screen')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    getDisplayMedia.mockResolvedValue(screenOf(screenTrack))
    // jsdomの動画は読み込みを終えないので、背景の読み込み待ちのまま退出する
    const starting = sdk.addCameraTrack(undefined, 'screen')
    await vi.waitFor(() => expect(fake.FakeProcessor.instances.length).toBe(1))

    await sdk.leaveRoom({ silent: true })

    await expect(starting).resolves.toBe(false)
    expect(cameraTrack.stopped).toBe(true)
    expect(screenTrack.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when the screen behind the camera stops being shared', () => {
    const lostMessage = '背景に映す画面の共有が終わったため、カメラを止めました'
    const publishedCameras = () =>
      Array.from(room(0).localParticipant.trackPublications.values()).filter(
        p => (p as { source: string }).source === 'camera'
      )
    const prepare = async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      const screen = new fake.FakeTrack('video', 'screen')
      const permission = defer()
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) => {
          if (!constraints.video) return microphone()
          await permission.promise
          return { getVideoTracks: () => [camera] }
        }
      )
      getDisplayMedia.mockResolvedValue(screenOf(screen))
      const starting = sdk.addCameraTrack(undefined, 'screen')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
      return { camera, screen, permission, starting }
    }
    const loadBackground = async () => {
      await vi.waitFor(() => expect(createdVideos()).toHaveLength(1))
      at(createdVideos(), 0).dispatchEvent(new Event('loadedmetadata'))
    }
    let createdVideos: () => HTMLVideoElement[]

    beforeEach(() => {
      stubBrowserApis()
      fake.faults.target = { op: 'loadVideo', index: 1, mode: 'hang' }
      const create = vi.mocked(document.createElement)
      create.mockClear()
      createdVideos = () =>
        create.mock.results
          .map(r => r.value as HTMLElement)
          .filter(e => e instanceof HTMLVideoElement)
    })
    afterEach(() => {
      vi.restoreAllMocks()
      vi.stubGlobal('AudioContext', fake.FakeAudioContext)
    })

    it('does not wait for the camera permission', async () => {
      const { camera, screen, permission, starting } = await prepare()
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])

      // 後から許可されたカメラは、使わずに止める
      permission.resolve()
      await vi.waitFor(() => expect(camera.stopped).toBe(true))
      expect(fake.FakeProcessor.instances).toEqual([])
      expect(publishedCameras()).toEqual([])
    })

    it('gives the camera back when it ends before the background is ready', async () => {
      const { camera, screen, permission, starting } = await prepare()
      permission.resolve()
      await vi.waitFor(() => expect(createdVideos()).toHaveLength(1))
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })

    it('does not publish the last picture while another video is being published', async () => {
      const { camera, screen, permission, starting } = await prepare()
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })
      vi.mocked(createLocalScreenTracks).mockResolvedValue([
        new fake.FakeTrack('video', Track.Source.ScreenShare)
      ] as never)
      const sharing = sdk.addScreenShareTrack()
      permission.resolve()
      await loadBackground()
      await settle()
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraStarting.value).toBe(false)
      publishing.resolve()
      await expect(sharing).resolves.toBe(true)
      await settle()
      expect(
        localParticipant.publishTrack.mock.calls.filter(
          ([track]) => track.source === 'camera'
        )
      ).toEqual([])
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })

    it('stops the camera that is on', async () => {
      const { camera, screen, permission, starting } = await prepare()
      permission.resolve()
      await loadBackground()
      await expect(starting).resolves.toBe(true)
      expect(publishedCameras()).toHaveLength(1)

      screen.end()

      await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
      expect(camera.stopped).toBe(true)
      expect(publishedCameras()).toEqual([])
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })
  })

  it('ends a camera start when the camera is unplugged before its picture arrives', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video ? { getVideoTracks: () => [camera] } : microphone()
    )
    fake.faults.target = { op: 'startProcessing', index: 1, mode: 'hang' }
    const onOpened = vi.fn()
    const starting = sdk.addCameraTrack(undefined, 'blur', undefined, onOpened)
    await vi.waitFor(() => expect(fake.faults.fired).toBe(true))
    camera.end()

    await expect(starting).resolves.toBe(false)
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
    expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['カメラが使えなくなったため、カメラを止めました']
    ])
  })

  it('keeps a pending camera start to the call it began in', async () => {
    await join('a')
    const camera = defer<{ getVideoTracks: () => unknown[] }>()
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video ? camera.promise : microphone()
    )
    const starting = sdk.addCameraTrack(undefined, 'original')
    expect(sdk.isCameraStarting.value).toBe(true)

    await sdk.leaveRoom()
    await join('b')
    expect(sdk.isCameraStarting.value).toBe(false)

    const cameraTrack = new fake.FakeTrack('video', 'camera')
    camera.resolve({ getVideoTracks: () => [cameraTrack] })
    await expect(starting).resolves.toBe(false)

    expect(cameraTrack.stopped).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish video'))).toEqual([])
  })

  it('stops the screen share audio stopped before its attribute is set', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    const attribute = defer()
    room(0).setAttributesGate = attribute.promise

    const starting = sdk.addScreenShareTrack()
    await vi.waitFor(() => expect(sdk.isScreenSharing.value).toBe(true))
    await vi.waitFor(() =>
      expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(2)
    )

    // 属性の更新が返ってこなくても、止めた時点で音声も止まる
    await sdk.stopScreenShare()
    expect(audio.stopped).toBe(true)
    attribute.resolve()
    await expect(starting).resolves.toBe(true)
    await settle()

    expect(audio.sid).toBeDefined()
    expect(
      room(0).localParticipant.trackPublications.has(audio.sid ?? '')
    ).toBe(false)
    expect(fake.log).toContain(
      `room1.setAttributes ${JSON.stringify({ [video.sid ?? '']: '' })}`
    )
  })

  it('gives up a screen share ended while another video is being published', async () => {
    await join('a')
    const publishing = defer()
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    getUserMedia.mockResolvedValue({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    const startingCamera = sdk.addCameraTrack()
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    )
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    const sharing = sdk.addScreenShareTrack()
    await settle()

    video.end()

    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenShareStarting.value).toBe(false)
    publishing.resolve()
    await expect(startingCamera).resolves.toBe(true)
    await expect(sharing).resolves.toBe(false)
    expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('releases the media of a camera that is on when leaving', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await expect(sdk.addCameraTrack(undefined, 'original')).resolves.toBe(true)
    expect(sdk.isCameraOn.value).toBe(true)

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      await sdk.leaveRoom()
      vi.runAllTimers()
    } finally {
      vi.useRealTimers()
    }

    expect(cameraTrack.stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(fake.FakeAudioContext.instances.every(c => c.closed)).toBe(true)
  })

  it('releases a microphone still being acquired when leaving', async () => {
    const microphoneTrack = new fake.FakeTrack('audio')
    const acquiring = defer<unknown>()
    getUserMedia.mockImplementation(async () => acquiring.promise)
    await join('a')
    expect(getUserMedia).toHaveBeenCalled()

    await sdk.leaveRoom()
    expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    acquiring.resolve({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    })

    await settle()
    expect(microphoneTrack.stopped).toBe(true)
    expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toEqual([])
  })

  it('mutes the microphone of the current call', async () => {
    await join('a')
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    const { mute, unmute } = micPublication.track
    expect(sdk.isMicOn.value).toBe(true)

    await sdk.toggleMicTrack()
    expect(mute).toHaveBeenCalledOnce()
    expect(sdk.isMicOn.value).toBe(false)
    await sdk.toggleMicTrack()
    expect(unmute).toHaveBeenCalledOnce()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('turns the microphone off when LiveKit withdraws it', async () => {
    await join('a')
    expect(sdk.isMicOn.value).toBe(true)
    const { localParticipant } = room(0)
    const [published] = localParticipant.trackPublications.values()
    const { track } = published as {
      track: InstanceType<typeof fake.FakeTrack>
    }

    await localParticipant.unpublishTrack(track)
    expect(sdk.isMicOn.value).toBe(false)
    expect(localParticipant.publishTrack).toHaveBeenCalledOnce()

    await sdk.toggleMicTrack()
    expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('shows the microphone as off when LiveKit mutes it', async () => {
    await join('a')
    const [published] = room(0).localParticipant.trackPublications.values()
    const { track } = published as {
      track: InstanceType<typeof fake.FakeTrack>
    }

    track.setMuted(true)
    expect(sdk.isMicOn.value).toBe(false)
    track.setMuted(false)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('sends sound again after the browser stopped the microphone', async () => {
    await join('a')
    const context = at(microphoneContexts(), 0)
    // 電話などで止められると、操作するまで動かせない
    context.state = 'interrupted'

    document.dispatchEvent(new Event('pointerup'))
    await vi.waitFor(() => expect(context.state).toBe('running'))

    context.state = 'interrupted'
    await sdk.leaveRoom({ silent: true })
    document.dispatchEvent(new Event('pointerup'))
    await settle()
    expect(context.state).toBe('interrupted')
  })

  it('shows the microphone as it is when muting fails', async () => {
    await join('a')
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    micPublication.track.mute.mockRejectedValueOnce(new Error('failed'))

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledOnce()
  })

  it('does not turn the microphone on before it exists', async () => {
    getUserMedia.mockRejectedValue(
      new DOMException('denied', 'NotAllowedError')
    )
    await join('a')

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(false)
  })

  it('prepares the microphone again when it could not be prepared', async () => {
    getUserMedia.mockRejectedValueOnce(
      new DOMException('denied', 'NotAllowedError')
    )
    await join('a')
    expect(sdk.isMicOn.value).toBe(false)

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toHaveLength(1)
  })

  it('cancels the microphone being prepared from the button', async () => {
    const acquiring = defer<ReturnType<typeof microphone>>()
    getUserMedia.mockImplementationOnce(async () => acquiring.promise)
    await join('a')
    expect(sdk.isMicStarting.value).toBe(true)

    await sdk.toggleMicTrack()
    expect(sdk.isMicStarting.value).toBe(false)
    const late = microphone()
    acquiring.resolve(late)
    await settle()

    expect(at(late.getAudioTracks(), 0).stopped).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toEqual([])
    expect(sdk.isMicOn.value).toBe(false)

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toHaveLength(1)
  })

  it('keeps showing the microphone as being prepared when a cancelled one arrives', async () => {
    const answers: ((stream: ReturnType<typeof microphone>) => void)[] = []
    getUserMedia.mockImplementation(
      () => new Promise(resolve => answers.push(resolve))
    )
    await join('a')
    await sdk.toggleMicTrack()
    void sdk.toggleMicTrack()
    await vi.waitFor(() => expect(answers).toHaveLength(2))

    answers[0]?.(microphone())
    await settle()

    expect(sdk.isMicStarting.value).toBe(true)
    answers[1]?.(microphone())
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(true))
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it('withdraws a camera stopped while it was being published again', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    await sdk.addCameraTrack()
    const { localParticipant } = room(0)
    const camera = publishedTracks().find(t => t.kind === 'video')
    if (!camera) throw new Error('the camera is not published')
    await localParticipant.unpublishTrack(camera, false)
    const publish = localParticipant.publishTrack.getMockImplementation()
    const publishing = defer()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return publish(track)
    })

    room(0).emit(RoomEvent.Reconnected)
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenLastCalledWith(
        camera,
        expect.anything()
      )
    )
    await sdk.stopCamera()
    publishing.resolve()
    await settle()

    expect(publishedTracks()).not.toContain(camera)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('publishes the microphone again when LiveKit could not republish it', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    // 公開し直しに失敗すると、止めずに外したままになる
    await localParticipant.unpublishTrack(micTrack, false)

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { track: unknown }).track === micTrack
        )
      ).toBe(true)
    )
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('turns off the microphone it cannot publish again, and publishes it from the button', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    await localParticipant.unpublishTrack(micTrack, false)
    failToPublish()

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    expect(micTrack.isMuted).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledWith(
      '再接続でマイクを共有できなかったため、マイクをオフにしました'
    )

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(micTrack.isMuted).toBe(false)
    expect(
      Array.from(localParticipant.trackPublications.values()).some(
        p => (p as { track: unknown }).track === micTrack
      )
    ).toBe(true)
  })

  describe('when another track failed to be published again in a reconnect', () => {
    /** LiveKitは、公開し直しを待っていた公開も失敗させる */
    const failWaiting = () =>
      room(0).localParticipant.publishTrack.mockRejectedValueOnce(
        new Error('another track could not be published')
      )

    it.each([
      ['the reconnect', false],
      ['unmuting', true]
    ])('publishes the microphone again on %s', async (_, isMuted) => {
      await join('a')
      if (isMuted) await sdk.toggleMicTrack()
      const { localParticipant } = room(0)
      const [track] = publishedTracks()
      if (!track) throw new Error('The microphone is not published')
      await localParticipant.unpublishTrack(track, false)
      failWaiting()

      if (isMuted) await sdk.toggleMicTrack()
      else room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(publishedTracks()).toEqual([track])
      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('publishes the microphone that was being started', async () => {
      const joining = sdk.joinRoom('a')
      failWaiting()
      await joining
      await settle()

      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('publishes the camera and the screen share', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      failWaiting()
      await expect(sdk.addCameraTrack()).resolves.toBe(true)

      shareTracks()
      failWaiting()
      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('does not publish a track again that was stopped meanwhile', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockClear()
      const waiting = defer()
      publishTrack.mockImplementationOnce(async () => {
        await waiting.promise
        throw new Error('another track could not be published')
      })
      const starting = sdk.addCameraTrack()
      await vi.waitFor(() => expect(publishTrack).toHaveBeenCalled())

      await sdk.stopCamera()
      waiting.resolve()

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  describe('when a reconnect begins while a track is being published', () => {
    /** 次の公開を、再接続の始まりで失敗させる */
    const cutOff = () => {
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockClear()
      publishTrack.mockImplementationOnce(async () => {
        room(0).state = ConnectionState.Reconnecting
        throw new Error('publish rejected by a reconnect')
      })
      return publishTrack
    }
    const reconnect = async () => {
      room(0).state = ConnectionState.Connected
      room(0).emit(RoomEvent.Reconnected)
      await settle()
    }
    /** つながるまで、やり直しも諦めもしていないか */
    const expectWaiting = async (publishTrack: unknown) => {
      await settle()
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }

    it.each([['starting'], ['unmuting'], ['publishing again']])(
      'publishes the microphone after it when %s',
      async operation => {
        await join('a')
        const [track] = publishedTracks()
        if (!track) throw new Error('The microphone is not published')
        const { localParticipant } = room(0)
        if (operation === 'starting')
          await localParticipant.unpublishTrack(track)
        else {
          if (operation === 'unmuting') await sdk.toggleMicTrack()
          await localParticipant.unpublishTrack(track, false)
        }
        await settle()
        const publishTrack = cutOff()

        if (operation === 'publishing again')
          room(0).emit(RoomEvent.Reconnected)
        else void sdk.toggleMicTrack()
        await expectWaiting(publishTrack)
        await reconnect()

        expect(publishedTracks().map(t => t.stopped)).toEqual([false])
        expect(sdk.isMicOn.value).toBe(true)
        expect(sdk.isMicStarting.value).toBe(false)
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('publishes the camera after it', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      const publishTrack = cutOff()
      const starting = sdk.addCameraTrack()
      await expectWaiting(publishTrack)
      await reconnect()

      await expect(starting).resolves.toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it.each([
      ['comes back', RoomEvent.Reconnected, ConnectionState.Connected],
      ['is lost', RoomEvent.Disconnected, ConnectionState.Disconnected]
    ])(
      'leaves no listener behind when the connection %s',
      async (_, event, state) => {
        await join('a')
        const events = [RoomEvent.Reconnected, RoomEvent.Disconnected]
        const target = room(0)
        const countListeners = () => events.map(e => target.listenerCount(e))
        const before = countListeners()
        getUserMedia.mockResolvedValueOnce({
          getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
        })
        const publishTrack = cutOff()
        const starting = sdk.addCameraTrack()
        await expectWaiting(publishTrack)
        expect(countListeners()).toEqual(before.map(n => n + 1))

        target.state = state
        target.emit(event)
        await starting

        expect(countListeners()).toEqual(before)
      }
    )

    it('does not publish the camera stopped while waiting', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      const publishTrack = cutOff()
      const starting = sdk.addCameraTrack()
      await expectWaiting(publishTrack)
      await sdk.stopCamera()
      await reconnect()

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('tells at once that LiveKit stopped the camera', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
      room(0).state = ConnectionState.Reconnecting
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockImplementationOnce(async track => {
        track.stop()
        throw new Error('publishing rejected as engine not connected')
      })

      await expect(sdk.addCameraTrack()).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledOnce()
    })

    describe('that also drops the video of the share being started', () => {
      const setUp = async () => {
        await join('a')
        const [video, audio] = shareTracks()
        const { publishTrack } = room(0).localParticipant
        const publish = publishTrack.getMockImplementation()
        // 映像を公開したら、音声の公開は再接続の始まりで失敗する
        publishTrack.mockImplementationOnce(async track => {
          const published = await publish?.(track)
          cutOff()
          return published
        })
        const starting = sdk.addScreenShareTrack()
        await vi.waitFor(() =>
          expect(room(0).state).toBe(ConnectionState.Reconnecting)
        )
        await room(0).localParticipant.unpublishTrack(video, false)
        return { video, audio, publishTrack, publish, starting }
      }

      it('publishes the video again and goes on', async () => {
        const { video, audio, starting } = await setUp()
        await reconnect()

        await expect(starting).resolves.toBe(true)
        await settle()
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(publishedTracks()).toEqual(
          expect.arrayContaining([video, audio])
        )
        expect(room(0).localParticipant.attributes).toEqual({
          [video.sid ?? '']: audio.sid
        })
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      })

      it('tells once when the video cannot be published again', async () => {
        const { video, audio, publishTrack, publish, starting } = await setUp()
        publishTrack.mockImplementation(async track => {
          if (track === video) throw new Error('timeout')
          return publish?.(track)
        })
        onTestFinished(() => {
          if (publish) publishTrack.mockImplementation(publish)
        })
        await reconnect()

        await expect(starting).resolves.toBe(false)
        expect(sdk.isScreenSharing.value).toBe(false)
        expect([video.stopped, audio.stopped]).toEqual([true, true])
        expect(room(0).localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast.mock.calls).toEqual([
          ['再接続で映像を共有できなかったため、共有を止めました']
        ])
      })
    })

    it('gives up when the call ends instead', async () => {
      await join('a')
      const [video] = shareTracks()
      const publishTrack = cutOff()
      const starting = sdk.addScreenShareTrack()
      await expectWaiting(publishTrack)
      room(0).state = ConnectionState.Disconnected
      room(0).emit(RoomEvent.Disconnected)

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(video.stopped).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  describe('when LiveKit stops the microphone it could not publish', () => {
    const lostOnReconnect =
      '再接続でマイクを共有できなかったため、マイクをオフにしました'

    /** 再接続で外れたマイクの公開が、つながらないまま待っているところまで進める */
    const loseMicrophone = async () => {
      const { localParticipant } = room(0)
      const [lost] = publishedTracks()
      if (!lost) throw new Error('The microphone is not published')
      await localParticipant.unpublishTrack(lost, false)
      const publish = localParticipant.publishTrack.getMockImplementation()
      const waiting = defer()
      localParticipant.publishTrack.mockImplementation(async track => {
        if (track !== lost) return publish?.(track) as never
        await waiting.promise
        track.stop()
        throw new Error('publishing rejected as engine not connected')
      })
      onTestFinished(() => {
        if (publish) localParticipant.publishTrack.mockImplementation(publish)
      })
      const timeOut = async () => {
        waiting.resolve()
        await settle()
      }
      return { lost, timeOut }
    }
    /** 次に押したら、マイクを取り直して使えるか */
    const expectNewMicrophone = async () => {
      getUserMedia.mockClear()
      toast.addErrorToast.mockClear()
      await sdk.toggleMicTrack()
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(sdk.isMicOn.value).toBe(true)
      expect(publishedTracks().map(t => t.stopped)).toEqual([false])
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }

    /** 使えなくなったマイクを持ち続けていないか */
    const expectReleased = () =>
      expect(microphoneContexts().map(c => c.closed)).toEqual([true])

    it('takes a new one after the reconnect could not publish it', async () => {
      await join('a')
      const { timeOut } = await loseMicrophone()

      room(0).emit(RoomEvent.Reconnected)
      await timeOut()

      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostOnReconnect]])
      expectReleased()
      await expectNewMicrophone()
    })

    it('takes a new one after unmuting could not publish it', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { timeOut } = await loseMicrophone()

      const unmuting = sdk.toggleMicTrack()
      await timeOut()
      await unmuting

      expect(sdk.isMicOn.value).toBe(false)
      expect(sdk.isMicStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['マイクの共有に失敗しました']
      ])
      expectReleased()
      await expectNewMicrophone()
    })

    it('says nothing about the unmute that was cancelled, and takes a new one', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { timeOut } = await loseMicrophone()

      const unmuting = sdk.toggleMicTrack()
      await sdk.toggleMicTrack()
      await timeOut()
      await unmuting

      expect(toast.addErrorToast).not.toHaveBeenCalled()
      expectReleased()
      await expectNewMicrophone()
    })

    it.each([['before'], ['after']])(
      'tells once when unmuting began %s the reconnect and both waited for it',
      async order => {
        await join('a')
        await sdk.toggleMicTrack()
        const { timeOut } = await loseMicrophone()

        if (order === 'after') room(0).emit(RoomEvent.Reconnected)
        const unmuting = sdk.toggleMicTrack()
        if (order === 'before') room(0).emit(RoomEvent.Reconnected)
        await timeOut()
        await unmuting

        expect(sdk.isMicOn.value).toBe(false)
        expect(toast.addErrorToast).toHaveBeenCalledOnce()
        await expectNewMicrophone()
      }
    )

    it('takes a new one from the button before the reconnect ends', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { lost } = await loseMicrophone()
      lost.stop()

      await expectNewMicrophone()
      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('is only turned off by the button that showed it as on', async () => {
      await join('a')
      const { lost } = await loseMicrophone()
      lost.stop()
      expect(sdk.isMicOn.value).toBe(true)
      getUserMedia.mockClear()

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(false)
      expect(getUserMedia).not.toHaveBeenCalled()
      expectReleased()
      await expectNewMicrophone()
    })

    it('says nothing after the call was left', async () => {
      await join('a')
      const { timeOut } = await loseMicrophone()

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      await sdk.leaveRoom({ silent: true })
      await timeOut()

      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('tells only once that unmuting could not publish the microphone again', async () => {
    await join('a')
    await sdk.toggleMicTrack()
    const { localParticipant } = room(0)
    const [micTrack] = publishedTracks()
    if (!micTrack) throw new Error('The microphone is not published')
    await localParticipant.unpublishTrack(micTrack, false)
    const publishing = defer()
    localParticipant.publishTrack
      .mockImplementationOnce(async () => {
        await publishing.promise
        throw new Error('disconnected')
      })
      .mockRejectedValue(new Error('timeout'))
    const publish = localParticipant.publishTrack.getMockImplementation()
    onTestFinished(() => {
      if (publish) localParticipant.publishTrack.mockImplementation(publish)
    })

    const unmuting = sdk.toggleMicTrack()
    room(0).emit(RoomEvent.Reconnected)
    await settle()
    publishing.resolve()
    await unmuting

    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['マイクの共有に失敗しました']
    ])
  })

  it('tells that LiveKit stopped the microphone and the camera in a long reconnect', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    await sdk.addCameraTrack()
    for (const track of publishedTracks()) {
      await room(0).localParticipant.unpublishTrack(track, false)
      track.stop()
    }

    room(0).emit(RoomEvent.Reconnected)
    await settle()

    expect(sdk.isMicOn.value).toBe(false)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(toast.addErrorToast.mock.calls.flat().sort()).toEqual([
      '再接続でマイクを共有できなかったため、マイクをオフにしました',
      '再接続で映像を共有できなかったため、共有を止めました'
    ])
    // 止められたトラックは使えないので、ボタンから用意し直す
    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('keeps the microphone off when it cannot be published from the button', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    failToPublish()

    await sdk.toggleMicTrack()

    expect(micTrack.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenLastCalledWith(
      'マイクの共有に失敗しました'
    )
  })

  it('stays muted when the button cancels unmuting while it is published again', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const { track: micTrack } = Array.from(
      localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    const publishing = defer()
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    const unmuting = sdk.toggleMicTrack()
    await sdk.toggleMicTrack()
    publishing.resolve()
    await unmuting

    expect(micTrack.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
  })

  it('does not report the speaker of a call that has ended', async () => {
    await join('a')
    const mixerContextA = at(fake.FakeMixer.instances, 0).context
    const result = defer<'applied' | 'failed'>()
    vi.mocked(applySinkId).mockImplementation(async context =>
      context === mixerContextA ? result.promise : 'applied'
    )
    rtcSettings.audioOutputDeviceId.value = 'missing'
    await Promise.resolve()

    await sdk.leaveRoom()
    await join('b')
    result.resolve('failed')
    await settle()

    expect(addInfoToast).not.toHaveBeenCalled()
    rtcSettings.audioOutputDeviceId.value = ''
  })

  const setCanPublish = (index: number, canPublish: boolean) => {
    const target = room(index)
    const previous = target.localParticipant.permissions
    target.localParticipant.permissions = { canPublish }
    target.emit(
      RoomEvent.ParticipantPermissionsChanged,
      previous,
      target.localParticipant
    )
  }
  /** 長く出す知らせ */
  const notices = () => toast.addToast.mock.calls.map(([t]) => t.text)
  const granted = '発言権限が付与されました。マイクをオンにすると話せます'
  const revoked = '発言権限がなくなりました'

  it('releases the microphone when the speaking permission is revoked', async () => {
    const microphoneTrack = new fake.FakeTrack('audio')
    getUserMedia.mockImplementation(async () => ({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    }))
    await join('a')
    const micContext = at(microphoneContexts(), 0)

    setCanPublish(0, false)

    expect(sdk.canPublish.value).toBe(false)
    expect(sdk.isMicOn.value).toBe(false)
    expect(microphoneTrack.stopped).toBe(true)
    await vi.waitFor(() => expect(micContext.closed).toBe(true))
    expect(fake.log).toContain('room1.unpublish audio')
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
  })

  it('leaves the microphone to the user when speaking comes back after LiveKit withdrew it', async () => {
    await join('a')
    const { trackPublications } = room(0).localParticipant
    await room(0).localParticipant.unpublishTrack(at(publishedTracks(), 0))
    expect(sdk.isMicOn.value).toBe(false)

    setCanPublish(0, false)
    setCanPublish(0, true)
    await settle()
    expect(trackPublications.size).toBe(0)
    expect(getUserMedia).toHaveBeenCalledOnce()

    await sdk.toggleMicTrack()
    expect(trackPublications.size).toBe(1)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('tells when speaking is allowed or not, and nothing about other permissions', async () => {
    await join('a')
    setCanPublish(0, true)
    expect(notices()).toEqual([])

    setCanPublish(0, false)
    setCanPublish(0, false)
    expect(notices()).toEqual([revoked])
    toast.addToast.mockReturnValueOnce(7)
    setCanPublish(0, true)
    expect(notices()).toEqual([revoked, granted])
    // 付与のすぐ後に外されたら、付与の知らせを残さない
    setCanPublish(0, false)
    expect(toast.addToast).toHaveBeenLastCalledWith(
      { type: 'info', text: revoked, timeout: 10000 },
      7
    )

    room(0).emit(
      RoomEvent.ParticipantPermissionsChanged,
      { canPublish: false },
      { identity: 'other_device', permissions: { canPublish: true } }
    )
    expect(notices()).toHaveLength(3)
  })

  it('takes the notice away when the call ends', async () => {
    await join('a')
    toast.addToast.mockReturnValueOnce(7).mockReturnValueOnce(8)
    setCanPublish(0, false)
    setCanPublish(0, true)
    expect(toast.deleteToast).not.toHaveBeenCalled()

    await sdk.leaveRoom()
    expect(toast.deleteToast.mock.calls).toEqual([[8]])

    await join('b')
    setCanPublish(1, false)
    expect(toast.addToast).toHaveBeenLastCalledWith(
      { type: 'info', text: revoked, timeout: 10000 },
      undefined
    )
  })

  it('stops the video when the speaking permission is revoked', async () => {
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await join('a')
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)

    setCanPublish(0, false)

    await vi.waitFor(() =>
      expect(room(0).localParticipant.trackPublications.size).toBe(0)
    )
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('stops the microphone and the screen share before withdrawing them on revoke', async () => {
    const source = new fake.FakeTrack('audio')
    getUserMedia.mockImplementation(async () => ({
      getTracks: () => [source],
      getAudioTracks: () => [source]
    }))
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const withdrawing = defer()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await withdrawing.promise
      await unpublish?.(track, stop)
    })

    setCanPublish(0, false)

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(source.stopped).toBe(true)
    await vi.waitFor(() =>
      expect(at(microphoneContexts(), 0).closed).toBe(true)
    )
    withdrawing.resolve()
    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.size).toBe(0)
    )
  })

  it('stops video LiveKit could not republish when speaking is revoked', async () => {
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await join('a')
    await sdk.addCameraTrack(undefined, 'blur')
    const { localParticipant } = room(0)
    const published = Array.from(
      localParticipant.trackPublications.values(),
      p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
    ).find(t => t.kind === 'video')
    if (!published) throw new Error('camera is not published')
    await localParticipant.unpublishTrack(published, false)

    setCanPublish(0, false)

    await vi.waitFor(() => expect(cameraTrack.stopped).toBe(true))
    expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
  })

  it('withdraws the screen share audio left without its video when speaking is revoked', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    // 公開し直しに失敗した映像は、止めずに外したままになる
    await localParticipant.unpublishTrack(video, false)

    setCanPublish(0, false)

    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.size).toBe(0)
    )
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('does not publish a microphone revoked while it is acquired', async () => {
    const [first, second] = [microphone(), microphone()]
    const [oldTrack, newTrack] = [first, second].map(m => m.getAudioTracks()[0])
    const answers = [defer<typeof first>(), defer<typeof first>()]
    answers.forEach(({ promise }) =>
      getUserMedia.mockImplementationOnce(() => promise)
    )
    await join('a')
    expect(getUserMedia).toHaveBeenCalledTimes(1)

    setCanPublish(0, false)
    expect(sdk.isMicStarting.value).toBe(false)
    setCanPublish(0, true)
    const starting = sdk.toggleMicTrack()
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
    answers[0]?.resolve(first)
    await settle()
    expect(oldTrack?.stopped).toBe(true)
    expect(sdk.isMicStarting.value).toBe(true)

    answers[1]?.resolve(second)
    await starting
    expect(newTrack?.stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(1)
    expect(microphoneContexts().filter(c => !c.closed)).toHaveLength(1)
  })

  it('withdraws a microphone revoked while it is published', async () => {
    const publishing = defer()
    const joining = sdk.joinRoom('a')
    room(0).publishGate = publishing.promise
    await joining
    const { localParticipant } = room(0)
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalled()
    )

    setCanPublish(0, false)
    publishing.resolve()
    await settle()

    expect(localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
    expect(microphoneContexts().every(c => c.closed)).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('does not prepare the microphone from the button without the speaking permission', async () => {
    await join('a')
    setCanPublish(0, false)
    await vi.waitFor(() =>
      expect(room(0).localParticipant.trackPublications.size).toBe(0)
    )

    await sdk.toggleMicTrack()

    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
  })

  /** 参加し終える前に発言権限が付く */
  const joinGranted = async () => {
    const connecting = defer()
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const target = room(0)
    target.localParticipant.permissions = { canPublish: false }
    target.connecting = connecting.promise
    const connect = vi.spyOn(target, 'connect')
    await vi.waitFor(() => expect(connect).toHaveBeenCalled())
    setCanPublish(0, true)
    await settle()
    connecting.resolve()
    await joining
    await settle()
    return target.localParticipant.trackPublications
  }

  it('does not speak on its own when the permission is granted before the join finishes', async () => {
    const publications = await joinGranted()

    expect(sdk.canPublish.value).toBe(true)
    expect(notices()).toEqual([granted])
    expect(getUserMedia).not.toHaveBeenCalled()

    await sdk.toggleMicTrack()
    expect(publications.size).toBe(1)
    expect(sdk.isMicOn.value).toBe(true)
  })

  describe('webinar', () => {
    const joinWith = async (metadata: string, asWebinar = false) => {
      const joining = sdk.joinRoom('a', asWebinar)
      room(0).metadata = metadata
      await joining
      await settle()
    }

    it.each([
      ['{"isWebinar":true}', true],
      ['{"isWebinar":false}', false],
      ['', false],
      ['null', false],
      ['broken', false]
    ])('is read from the metadata %s', async (metadata, isWebinar) => {
      await joinWith(metadata)
      expect(sdk.isWebinar.value).toBe(isWebinar)

      await sdk.leaveRoom()
      expect(sdk.isWebinar.value).toBe(false)
      expect(sdk.canPublish.value).toBe(false)
      expect(sdk.participants.value).toEqual([])
    })

    it('follows the metadata during the call, but not that of an earlier call', async () => {
      await joinWith('')
      room(0).emit(RoomEvent.RoomMetadataChanged, '{"isWebinar":true}')
      expect(sdk.isWebinar.value).toBe(true)

      await join('b')
      room(0).emit(RoomEvent.RoomMetadataChanged, '{"isWebinar":true}')
      expect(sdk.isWebinar.value).toBe(false)
    })

    it('lists who can speak as LiveKit tells', async () => {
      const other = {
        identity: 'other_device',
        attributes: {},
        permissions: { canPublish: false }
      }
      await joinWith('{"isWebinar":true}')
      room(0).remoteParticipants.set(other.identity, other)
      room(0).emit(RoomEvent.ParticipantConnected, other)
      const me = { identity: 'me_device', isLocal: true, canPublish: true }
      const listed = { identity: 'other_device', isLocal: false }
      expect(sdk.participants.value).toEqual([
        me,
        { ...listed, canPublish: false }
      ])

      other.permissions = { canPublish: true }
      room(0).emit(
        RoomEvent.ParticipantPermissionsChanged,
        { canPublish: false },
        other
      )
      expect(sdk.participants.value).toEqual([
        me,
        { ...listed, canPublish: true }
      ])

      setCanPublish(0, false)
      expect(sdk.participants.value).toEqual([
        { ...me, canPublish: false },
        { ...listed, canPublish: true }
      ])
      expect(notices()).toEqual([revoked])
    })

    it('tells the user when they meant a webinar but joined a call', async () => {
      await joinWith('', true)
      expect(notices()).toEqual([
        '通話がすでに始まっていたため、ウェビナーではなく通常のQallとして参加しました'
      ])
    })

    it.each([
      ['{"isWebinar":true}', true],
      ['', false]
    ])(
      'tells nothing when the call is what they meant',
      async (m, asWebinar) => {
        await joinWith(m, asWebinar)
        expect(notices()).toEqual([])
      }
    )
  })

  it('plays no sound before the output device is decided', async () => {
    const decideSinks = holdSinks()
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(applySinkId).toHaveBeenCalled())
    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    await new Promise(r => setTimeout(r, 0))
    expect(fake.FakeMixer.instances.flatMap(m => m.played)).toEqual([])

    decideSinks()
    await joining
    expect(joinedChannel()).toBe('a')
    await vi.waitFor(() =>
      expect(fake.FakeMixer.instances.flatMap(m => m.played)).toEqual([
        'qall_start'
      ])
    )
  })

  describe('with a speaker that needs the microphone permission', () => {
    const sinks = new Map<unknown, string>()
    let isAllowed = false
    /** 受信した音声を鳴らした出力先 */
    const voiceSinks: (string | undefined)[] = []
    const { onOutput } = fake.FakeAudioContext
    const effectSinks = () =>
      fake.FakeMixer.instances.map(m => sinks.get(m.context))
    const playVoice = () =>
      sdk.receivedAudio.value?.play(
        {} as never,
        document.createElement('audio'),
        1
      )

    beforeEach(() => {
      vi.stubGlobal('MediaStream', class {})
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
      sinks.clear()
      voiceSinks.length = 0
      fake.FakeAudioContext.onOutput = context => {
        voiceSinks.push(sinks.get(context))
      }
      isAllowed = false
      rtcSettings.audioOutputDeviceId.value = 'headset'
      vi.mocked(applySinkId).mockImplementation(async (context, deviceId) => {
        if (deviceId !== '' && !isAllowed) return 'failed'
        sinks.set(context, deviceId)
        Object.assign(context, { sinkId: deviceId })
        return 'applied'
      })
    })
    afterEach(() => {
      fake.FakeAudioContext.onOutput = onOutput
      rtcSettings.audioOutputDeviceId.value = ''
      vi.mocked(applySinkId).mockImplementation(async () => 'applied')
    })

    it('plays the voices and the sounds on it once the microphone is allowed', async () => {
      const prompt = defer<ReturnType<typeof microphone>>()
      getUserMedia.mockImplementationOnce(async () => prompt.promise)
      await join('a')
      playVoice()
      expect(voiceSinks).toEqual([])

      isAllowed = true
      prompt.resolve(microphone())
      await settle()

      expect(voiceSinks).toEqual(['headset'])
      expect(effectSinks()).toEqual(['headset'])
      expect(addInfoToast).not.toHaveBeenCalled()
    })

    it.each([
      [
        'denied',
        () =>
          getUserMedia.mockRejectedValueOnce(
            new DOMException('denied', 'NotAllowedError')
          )
      ],
      [
        'not needed',
        () => {
          room(0).localParticipant.permissions.canPublish = false
        }
      ]
    ])(
      'plays them on the default speaker when the microphone is %s',
      async (_, prepare) => {
        const joining = sdk.joinRoom('a')
        prepare()
        await joining
        playVoice()
        await settle()

        expect(voiceSinks).toEqual([''])
        expect(effectSinks()).toEqual([''])
        expect(addInfoToast).toHaveBeenCalledOnce()
      }
    )

    it('does not keep the voices waiting when the permission is granted while joining', async () => {
      await joinGranted()
      playVoice()
      await settle()

      expect(voiceSinks).toEqual([''])
      expect(effectSinks()).toEqual([''])
    })

    it('moves the voices to it when a listener is allowed to speak', async () => {
      const joining = sdk.joinRoom('a')
      room(0).localParticipant.permissions = { canPublish: false }
      await joining
      playVoice()
      await settle()
      expect(voiceSinks).toEqual([''])

      setCanPublish(0, true)
      isAllowed = true
      await sdk.toggleMicTrack()
      await settle()
      expect([...sinks.values()]).toEqual(['headset', 'headset'])
    })

    it('moves the voices and the sounds to the speaker chosen during the call', async () => {
      isAllowed = true
      await join('a')
      expect([...sinks.values()]).toEqual(['headset', 'headset'])

      rtcSettings.audioOutputDeviceId.value = 'monitor'
      await settle()
      expect([...sinks.values()]).toEqual(['monitor', 'monitor'])
    })

    it('starts nothing on the previous speaker while another one is being applied', async () => {
      isAllowed = true
      await join('a')
      await settle()
      playVoice()
      const { played } = at(fake.FakeMixer.instances, 0)
      const enter = (identity: string) =>
        room(0).emit(RoomEvent.ParticipantConnected, { identity })
      expect([voiceSinks, played]).toEqual([['headset'], ['qall_start']])

      const applySink = vi.mocked(applySinkId).getMockImplementation()
      if (!applySink) throw new Error('applySinkId is not implemented')
      const applying = defer()
      vi.mocked(applySinkId).mockImplementation(async (...args) => {
        await applying.promise
        return applySink(...args)
      })
      rtcSettings.audioOutputDeviceId.value = 'monitor'
      playVoice()
      enter('b_device')
      await settle()
      playVoice()
      enter('c_device')
      await settle()
      expect([voiceSinks, played]).toEqual([['headset'], ['qall_start']])

      applying.resolve()
      await settle()
      enter('d_device')
      expect(voiceSinks).toEqual(['headset', 'monitor', 'monitor'])
      expect(played).toEqual(['qall_start', 'qall_joined'])
    })

    it('does not keep the voices waiting for a microphone that was cancelled', async () => {
      getUserMedia.mockImplementationOnce(() => new Promise(() => undefined))
      await join('a')
      playVoice()
      expect(voiceSinks).toEqual([])

      await sdk.toggleMicTrack()
      await settle()
      expect(voiceSinks).toEqual([''])
      expect(effectSinks()).toEqual([''])

      isAllowed = true
      await sdk.toggleMicTrack()
      await settle()
      expect([...sinks.values()]).toEqual(['headset', 'headset'])
    })
  })

  describe('camera background', () => {
    const unreadable =
      '背景のファイルを読み込めないため、カメラを始められませんでした。ほかのファイルを選んでください'
    const file = (type: string) => new File(['x'], 'background', { type })
    const startCamera = async (
      ...[type, backgroundFile]: [
        Parameters<typeof sdk.addCameraTrack>[1],
        File?
      ]
    ) => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })
      const started = await sdk.addCameraTrack(undefined, type, backgroundFile)
      const { startProcessing } = at(fake.FakeProcessor.instances, 0)
      return { started, camera, startProcessing }
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it.each([
      [
        'file',
        file('image/png'),
        { backgroundImage: { close: expect.any(Function) } }
      ],
      ['file', file('video/mp4'), { backgroundImage: expect.any(Object) }],
      ['blur', undefined, { blurRadius: 10 }]
    ] as const)('uses %s (%o)', async (type, backgroundFile, options) => {
      stubBrowserApis()
      const { started, startProcessing } = await startCamera(
        type,
        backgroundFile
      )

      expect(started).toBe(true)
      expect(startProcessing.mock.calls[0]?.[1]).toEqual(options)
    })

    it('publishes the camera as it is when no background is chosen', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })

      await expect(sdk.addCameraTrack(undefined, 'original')).resolves.toBe(
        true
      )
      expect(fake.FakeProcessor.instances).toEqual([])
      const { calls } = room(0).localParticipant.publishTrack.mock
      expect(calls.at(-1)?.[0]).toMatchObject({ inner: camera })

      await sdk.stopCamera()
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraOn.value).toBe(false)
    })

    it.each([
      ['no file', undefined, 'カメラの共有に失敗しました'],
      ['a file without a type', file(''), unreadable],
      [
        'a file that is neither an image nor a video',
        file('application/pdf'),
        unreadable
      ]
    ])(
      'does not show the real background for %s',
      async (_, backgroundFile, message) => {
        stubBrowserApis()
        const { started, camera, startProcessing } = await startCamera(
          'file',
          backgroundFile
        )

        expect(started).toBe(false)
        expect(startProcessing).not.toHaveBeenCalled()
        expect(camera.stopped).toBe(true)
        expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(message)
      }
    )

    it.each([
      ['loadVideo', 'video/mp4'],
      ['createImageBitmap', 'image/svg+xml']
    ])('tells that the file cannot be read (%s)', async (op, type) => {
      stubBrowserApis()
      fake.faults.target = { op, index: 1, mode: 'reject' }
      const { started, camera, startProcessing } = await startCamera(
        'file',
        file(type)
      )

      expect(started).toBe(false)
      expect(startProcessing).not.toHaveBeenCalled()
      expect(camera.stopped).toBe(true)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(unreadable)
      await sdk.leaveRoom({ silent: true })
      expect([...fake.borrowed.values()]).toEqual([])
    })

    it('plays the video without opening it in full screen', async () => {
      stubBrowserApis()
      const { startProcessing } = await startCamera('file', file('video/mp4'))

      expect(startProcessing.mock.calls[0]?.[1]).toMatchObject({
        backgroundImage: { playsInline: true }
      })
    })

    it('gives the video itself, as large as its picture', async () => {
      const { videoSize } = stubBrowserApis()
      const { startProcessing } = await startCamera('file', file('video/mp4'))

      const { backgroundImage: video } = startProcessing.mock.calls[0]?.[1] as {
        backgroundImage: HTMLVideoElement
      }
      expect(video).toBeInstanceOf(HTMLVideoElement)
      expect([video.width, video.height]).toEqual([640, 360])

      // 共有しているウィンドウの大きさは途中で変わる
      Object.assign(videoSize, { width: 300, height: 200 })
      video.dispatchEvent(new Event('resize'))
      expect([video.width, video.height]).toEqual([300, 200])
    })

    it.each(['file', 'screen'] as const)(
      'does not show the real background when the %s has no picture',
      async type => {
        stubBrowserApis().videoSize.width = 0
        const screen = new fake.FakeTrack('video', 'screen')
        getDisplayMedia.mockResolvedValue(screenOf(screen))
        const { started, camera, startProcessing } = await startCamera(
          type,
          file('video/mp4')
        )

        expect(started).toBe(false)
        expect(startProcessing).not.toHaveBeenCalled()
        expect(camera.stopped).toBe(true)
        expect(screen.stopped).toBe(type === 'screen')
        await sdk.leaveRoom({ silent: true })
        expect([...fake.borrowed.values()]).toEqual([])
      }
    )
  })

  describe('pairing of a remote screen share', () => {
    const sharer = (videoSid: string, audioSid: string) => ({
      identity: 'other_device',
      attributes: { [videoSid]: audioSid }
    })
    const share = (
      event: RoomEvent.TrackSubscribed | RoomEvent.TrackUnsubscribed,
      participant: ReturnType<typeof sharer>
    ) => {
      const [[videoSid, audioSid] = []] = Object.entries(participant.attributes)
      for (const [kind, trackSid] of [
        ['video', videoSid],
        ['audio', audioSid]
      ]) {
        const track = { kind }
        const held = event === RoomEvent.TrackSubscribed ? track : undefined
        const publication = { kind, trackSid, track: held }
        room(0).emit(event, track, publication, participant)
      }
    }
    const pairs = () => Object.fromEntries(sdk.screenShareTrackSidMap.value)

    it.each([true, false])(
      'comes back when only this side reconnects (microphone: %s)',
      async canPublish => {
        const joining = sdk.joinRoom('a')
        room(0).localParticipant.permissions.canPublish = canPublish
        await joining
        const other = sharer('TR_v', 'TR_a')
        room(0).remoteParticipants.set(other.identity, other)
        room(0).emit(RoomEvent.ParticipantConnected, other)
        share(RoomEvent.TrackSubscribed, other)
        expect(pairs()).toEqual({ TR_v: 'TR_a' })

        // 属性は変わらないので、変更は届かない
        share(RoomEvent.TrackUnsubscribed, other)
        expect(pairs()).toEqual({})
        room(0).emit(RoomEvent.Reconnected)
        share(RoomEvent.TrackSubscribed, other)

        expect(pairs()).toEqual({ TR_v: 'TR_a' })
      }
    )

    it('follows a share that was replaced while reconnecting', async () => {
      await join('a')
      const before = sharer('TR_v', 'TR_a')
      room(0).remoteParticipants.set(before.identity, before)
      room(0).emit(RoomEvent.ParticipantConnected, before)
      share(RoomEvent.TrackSubscribed, before)

      share(RoomEvent.TrackUnsubscribed, before)
      const after = sharer('TR_v2', 'TR_a2')
      room(0).remoteParticipants.set(after.identity, after)
      room(0).emit(RoomEvent.Reconnected)
      share(RoomEvent.TrackSubscribed, after)

      expect(pairs()).toEqual({ TR_v2: 'TR_a2' })
    })

    it('is read for participants who were sharing before the join', async () => {
      const joining = sdk.joinRoom('a')
      const other = sharer('TR_v', 'TR_a')
      room(0).remoteParticipants.set(other.identity, other)
      await joining
      share(RoomEvent.TrackSubscribed, other)

      expect(pairs()).toEqual({ TR_v: 'TR_a' })
    })
  })

  it.each([
    ['the microphone of someone else', 'TR_v', 'TR_mic'],
    ['only tracks of someone else', 'TR_share', 'TR_mic']
  ])(
    'ignores a pair a participant wrote with %s',
    async (_, videoSid, audioSid) => {
      await join('a')
      const writer = {
        identity: 'writer_device',
        attributes: { [videoSid]: audioSid }
      }
      const other = { identity: 'other_device', attributes: {} }
      for (const participant of [writer, other]) {
        room(0).remoteParticipants.set(participant.identity, participant)
      }
      room(0).emit(
        RoomEvent.ParticipantAttributesChanged,
        writer.attributes,
        writer
      )
      const publish = (kind: string, trackSid: string, owner: object) => {
        const track = { kind }
        const publication = { kind, trackSid, track }
        room(0).emit(RoomEvent.TrackSubscribed, track, publication, owner)
      }
      publish('video', 'TR_v', writer)
      publish('video', 'TR_share', other)
      publish('audio', 'TR_mic', other)

      expect([...sdk.screenShareTrackSidMap.value]).toEqual([])
    }
  )

  it.each([
    ['its camera as the audio', 'TR_share', 'TR_camera', []],
    ['its microphone as the video', 'TR_mic', 'TR_shareAudio', []],
    ['the same track as both', 'TR_shareAudio', 'TR_shareAudio', []],
    [
      'its camera as the audio of a share not received yet',
      'TR_later',
      'TR_camera',
      []
    ],
    [
      'the audio of a share whose video is not received yet',
      'TR_later',
      'TR_shareAudio',
      [['TR_later', 'TR_shareAudio']]
    ],
    [
      'the video of a share whose audio is not received yet',
      'TR_share',
      'TR_later',
      [['TR_share', 'TR_later']]
    ]
  ])(
    'pairs only a video with an audio when a participant wrote %s',
    async (_, videoSid, audioSid, expected) => {
      await join('a')
      const writer = {
        identity: 'writer_device',
        attributes: { [videoSid]: audioSid }
      }
      room(0).remoteParticipants.set(writer.identity, writer)
      room(0).emit(RoomEvent.ParticipantConnected, writer)
      for (const [kind, trackSid] of [
        ['video', 'TR_share'],
        ['video', 'TR_camera'],
        ['audio', 'TR_mic'],
        ['audio', 'TR_shareAudio']
      ]) {
        const track = { kind }
        const publication = { kind, trackSid, track }
        room(0).emit(RoomEvent.TrackSubscribed, track, publication, writer)
      }

      expect([...sdk.screenShareTrackSidMap.value]).toEqual(expected)
    }
  )

  it('leaves the attributes that are not of a screen share alone', async () => {
    await join('a')
    const { localParticipant } = room(0)
    localParticipant.attributes = { mode: 'test', TR_old: 'TR_oldAudio' }
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    localParticipant.trackPublications.delete(video.sid ?? '')
    video.sid = 'TR_republished'
    localParticipant.trackPublications.set(video.sid, {
      trackSid: video.sid,
      track: video,
      kind: 'video',
      source: video.source
    })

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        mode: 'test',
        [video.sid ?? '']: audio.sid
      })
    )
  })

  it('does not show a track that was gone before the connection came back', async () => {
    await join('a')
    const other = { identity: 'other_device', attributes: {} }
    const track = { kind: 'video' }
    // LiveKitは、つながるまで溜めた知らせを、外れた知らせより後に出す
    const publication = { kind: 'video', trackSid: 'TR_v', track: undefined }
    room(0).emit(RoomEvent.TrackUnsubscribed, track, publication, other)
    room(0).emit(RoomEvent.TrackSubscribed, track, publication, other)

    expect(sdk.tracksMap.value.has('TR_v')).toBe(false)
  })

  it('keeps the media of tracks LiveKit republishes after a reconnect', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)
    const { localParticipant } = room(0)
    const micTrack = Array.from(localParticipant.trackPublications.values())
      .map(p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track)
      .find(t => t.kind === 'audio' && t.source === Track.Source.Microphone)

    const oldVideoSid = video.sid ?? ''
    await room(0).republishAllTracks()

    expect(processor.stopped).toBe(false)
    expect(cameraTrack.stopped).toBe(false)
    // 加工したマイクを取り直さず、そのまま公開し直す
    expect(micTrack?.restartTrack).not.toHaveBeenCalled()
    // 新しいSIDで画面共有の映像と音声の対応を送り直す
    expect(video.sid).not.toBe(oldVideoSid)
    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    )
    expect(sdk.screenShareTrackSidMap.value.get(video.sid ?? '')).toBe(
      audio.sid
    )
    await sdk.toggleMicTrack()
    expect(micTrack?.mute).toHaveBeenCalledOnce()

    await sdk.stopCamera()
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    await sdk.stopScreenShare()
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(
      Array.from(localParticipant.trackPublications.values()).map(
        p => (p as { source: string }).source
      )
    ).toEqual([Track.Source.Microphone])
  })

  it('resends the screen share attribute that failed when the connection comes back', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    localParticipant.setAttributes.mockRejectedValueOnce(new Error('timeout'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await room(0).republishAllTracks()
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    warn.mockRestore()
    expect(localParticipant.attributes).toEqual({})

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    )
  })

  it('clears the resent screen share attribute when the share stops meanwhile', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const attribute = defer()
    room(0).setAttributesGate = attribute.promise

    await room(0).republishAllTracks()
    await sdk.stopScreenShare()
    attribute.resolve()

    await vi.waitFor(() => expect(localParticipant.attributes).toEqual({}))
    await new Promise(r => setTimeout(r, 0))
    expect(localParticipant.attributes).toEqual({})
    expect(sdk.screenShareTrackSidMap.value.size).toBe(0)
  })

  it('stops both screen share tracks even if withdrawing the video fails', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const failure = defer()
    // LiveKitと同じく、公開一覧から外したあとのネゴシエーションで失敗する
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      if (track === video) {
        await failure.promise
        throw new Error('negotiation failed')
      }
    })

    const stopping = sdk.stopScreenShare()
    // 公開の取り下げを待たずに、手元では両方止まる
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    failure.resolve()
    await stopping

    expect(localParticipant.trackPublications.has(audio.sid ?? '')).toBe(false)
    expect(localParticipant.attributes[videoSid]).toBeUndefined()
    expect(toast.addErrorToast).not.toHaveBeenCalled()
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('does not report a share that has stopped when only its pairing remains', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    await sdk.addScreenShareTrack()
    room(0).localParticipant.setAttributes.mockRejectedValueOnce(
      new Error('Request to update local metadata timed out')
    )

    await sdk.stopScreenShare()

    expect([video.stopped, audio.stopped]).toEqual([true, true])
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('goes on sharing what a reconnect published again while the pairing was being sent', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    const { localParticipant } = room(0)
    const timeout = defer()
    localParticipant.setAttributes.mockImplementationOnce(async () => {
      await timeout.promise
      throw new Error('Request to update local metadata timed out')
    })
    const starting = sdk.addScreenShareTrack()
    await vi.waitFor(() =>
      expect(localParticipant.setAttributes).toHaveBeenCalled()
    )

    await room(0).republishAllTracks()
    room(0).emit(RoomEvent.Reconnected)
    await settle()
    timeout.resolve()

    await expect(starting).resolves.toBe(true)
    expect([video.stopped, audio.stopped]).toEqual([false, false])
    expect(sdk.isScreenSharing.value).toBe(true)
    expect(localParticipant.attributes).toEqual({
      [video.sid ?? '']: audio.sid
    })
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('tells the user when the pairing cannot be sent again after a reconnect', async () => {
    await join('a')
    shareTracks()
    await sdk.addScreenShareTrack()
    room(0).localParticipant.setAttributes.mockRejectedValue(
      new Error('Request to update local metadata timed out')
    )

    await room(0).republishAllTracks()
    await settle()

    // つながり直したときにも送り直す
    room(0).emit(RoomEvent.Reconnected)
    await settle()

    expect(sdk.isScreenSharing.value).toBe(true)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['共有の音声が相手に届いていないかもしれません。共有し直してください']
    ])
  })

  describe('while the pairing is being sent again after a reconnect', () => {
    const lostPairing = '共有の音声が相手に届いていないかもしれません'
    const reconnect = async () => {
      await room(0).republishAllTracks()
      room(0).emit(RoomEvent.Reconnected)
      await settle()
    }
    const setUp = async () => {
      await join('a')
      const [video, audio] = shareTracks()
      await sdk.addScreenShareTrack()
      const { setAttributes } = room(0).localParticipant
      setAttributes.mockClear()
      const set = setAttributes.getMockImplementation()
      const timeout = defer()
      setAttributes.mockImplementation(async () => {
        await timeout.promise
        throw new Error('timed out')
      })
      await reconnect()
      expect(setAttributes.mock.calls.length).toBeGreaterThan(1)
      const fail = async () => {
        timeout.resolve()
        await settle()
      }
      const recover = () => {
        if (set) setAttributes.mockImplementation(set)
      }
      return { video, audio, fail, recover }
    }

    it('tells once when every try failed', async () => {
      const { fail } = await setUp()
      await fail()
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining(lostPairing)
      )
    })

    it('tells again when it fails after it had recovered', async () => {
      const { fail, recover } = await setUp()
      await fail()
      recover()
      await room(0).republishAllTracks()
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      room(0).localParticipant.setAttributes.mockRejectedValue(
        new Error('timed out')
      )
      await reconnect()
      expect(toast.addErrorToast).toHaveBeenCalledTimes(2)
    })

    it('tells again when it fails after the pairing had arrived late', async () => {
      const { video, audio, fail } = await setUp()
      await fail()
      const { localParticipant } = room(0)
      localParticipant.attributes = { [video.sid ?? '']: audio.sid ?? '' }
      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      await reconnect()
      expect(toast.addErrorToast).toHaveBeenCalledTimes(2)
    })

    it('does not tell about a pairing that a later reconnect replaced', async () => {
      const { video, audio, fail, recover } = await setUp()
      recover()
      await reconnect()
      await fail()
      expect(room(0).localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('does not tell when only the audio of the share has ended', async () => {
      const { audio, fail } = await setUp()
      await room(0).localParticipant.unpublishTrack(audio)
      await fail()
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('withdraws the screen share audio when only its video could not be published again', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    // 公開し直しに失敗した映像は、止めずに外したままになる
    await localParticipant.unpublishTrack(video, false)
    expect(sdk.isScreenSharing.value).toBe(true)

    await sdk.stopScreenShare()

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(
      Array.from(localParticipant.trackPublications.values()).map(
        p => (p as { source: string }).source
      )
    ).toEqual([Track.Source.Microphone])
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when sending the pairing of a new share times out', () => {
    /** 対応を送っているところまで進める。届いてから時間切れになることもある */
    const startSharing = async (isDelivered: boolean) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      await join('a')
      const [video, audio] = shareTracks()
      const { localParticipant } = room(0)
      const send = localParticipant.setAttributes.getMockImplementation()
      const waiting = defer()
      localParticipant.setAttributes.mockImplementationOnce(
        async attributes => {
          await waiting.promise
          if (isDelivered) await send?.(attributes)
          throw new Error('Request to update local metadata timed out')
        }
      )
      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(localParticipant.setAttributes).toHaveBeenCalledOnce()
      const timeOut = async () => {
        waiting.resolve()
        await settle()
      }
      return { video, audio, localParticipant, timeOut }
    }

    it.each([[true], [false]])(
      'goes on sharing the video when only its audio had ended (delivered: %s)',
      async isDelivered => {
        const { video, audio, localParticipant, timeOut } =
          await startSharing(isDelivered)
        audio.end()
        await localParticipant.unpublishTrack(audio)

        await timeOut()

        expect(video.stopped).toBe(false)
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('goes on sharing and tells that the sound may be missing', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(false)

      await timeOut()

      expect([video.stopped, audio.stopped]).toEqual([false, false])
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['共有の音声が相手に届いていないかもしれません。共有し直してください']
      ])

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    })

    it('says nothing while reconnecting, and sends it again after that', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(false)
      room(0).state = ConnectionState.SignalReconnecting
      await timeOut()
      expect(toast.addErrorToast).not.toHaveBeenCalled()

      localParticipant.setAttributes.mockRejectedValueOnce(
        new Error('Request to update local metadata timed out')
      )
      room(0).state = ConnectionState.Connected
      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    })

    it('says nothing when the pairing had been delivered', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(true)

      await timeOut()

      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('clears what was delivered after the share stopped', async () => {
      const { localParticipant, timeOut } = await startSharing(true)
      await sdk.stopScreenShare()

      await timeOut()

      expect(localParticipant.attributes).toEqual({})
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('tells that the share failed when LiveKit stopped the audio it could not publish', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await join('a')
    const [video, audio] = shareTracks()
    const { publishTrack } = room(0).localParticipant
    const publish = publishTrack.getMockImplementation()
    publishTrack.mockImplementation(async track => {
      if (track !== audio) return publish?.(track) as never
      track.stop()
      throw new Error('publishing rejected as engine not connected')
    })
    onTestFinished(() => {
      if (publish) publishTrack.mockImplementation(publish)
    })

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(video.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'スクリーン共有に失敗しました'
    )
  })

  describe('the data other participants send', () => {
    const receive = (text: string) => {
      const received = vi.fn()
      sdk.qallMitt.on('pushStamp', received)
      onTestFinished(() => sdk.qallMitt.off('pushStamp', received))
      room(0).emit(RoomEvent.DataReceived, new TextEncoder().encode(text))
      return received.mock.calls.flat()
    }

    it('shows a stamp', async () => {
      await join('a')
      expect(receive('{"type":"stamp","message":"stamp-id"}')).toEqual([
        'stamp-id'
      ])
    })

    it.each([
      [''],
      ['hello'],
      ['null'],
      ['1'],
      ['{"type":"stamp"}'],
      ['{"type":"stamp","message":""}'],
      ['{"type":"stamp","message":1}'],
      ['{"type":"stamp","message":{"id":"stamp-id"}}'],
      ['{"type":"other","message":"stamp-id"}']
    ])('ignores %j', async text => {
      await join('a')
      expect(receive(text)).toEqual([])
    })
  })

  it('clears the pairing only after the share is withdrawn', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const negotiation = defer()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      await negotiation.promise
    })

    const stopping = sdk.stopScreenShare()
    await new Promise(r => setTimeout(r, 0))
    // 取り下げが相手に届くまでは、音声が共有のものだと分かるよう残す
    expect(localParticipant.attributes[videoSid]).toBe(audio.sid)
    negotiation.resolve()
    await stopping

    expect(localParticipant.attributes[videoSid]).toBeUndefined()
  })

  it('clears the pairing even if the withdrawal does not return', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      await new Promise(() => undefined)
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      void sdk.stopScreenShare()
      await vi.advanceTimersByTimeAsync(3000)
      expect(localParticipant.attributes[videoSid]).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not report a stop the leave cut short', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const failure = defer()
    // 切断で送れなくなった属性の更新は、LiveKitでは時間切れで失敗する
    localParticipant.setAttributes.mockImplementation(async () => {
      await failure.promise
      throw new Error('Request to update local metadata timed out')
    })

    const stopping = sdk.stopScreenShare()
    await sdk.leaveRoom({ silent: true })
    failure.resolve()
    await stopping

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('keeps showing and can stop video LiveKit could not republish', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)
    const { localParticipant } = room(0)
    const videoTracks = Array.from(
      localParticipant.trackPublications.values(),
      p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
    ).filter(t => t.kind === 'video' || t === audio)

    // 公開し直しに失敗すると、止めずに外したままになる
    for (const track of videoTracks) {
      await localParticipant.unpublishTrack(track, false)
    }
    expect(sdk.isCameraOn.value).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(true)

    await sdk.stopCamera()
    expect(sdk.isCameraOn.value).toBe(false)
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    await sdk.stopScreenShare()
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when LiveKit could not republish the screen share', () => {
    const video = () => new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = () =>
      new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)

    /** 共有を始め、再接続で公開し直せずに外れたところまで進める */
    const loseShare = async () => {
      await join('a')
      const tracks = [video(), audio()] as const
      vi.mocked(createLocalScreenTracks).mockResolvedValue(tracks as never)
      await sdk.addScreenShareTrack()
      const { localParticipant } = room(0)
      for (const track of tracks) {
        await localParticipant.unpublishTrack(track, false)
      }
      localParticipant.attributes = {}
      return { localParticipant, tracks }
    }

    it('publishes it again and pairs its sound', async () => {
      const { localParticipant, tracks } = await loseShare()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      const [picture, sound] = tracks
      const published = Array.from(
        localParticipant.trackPublications.values(),
        p => (p as { track: unknown }).track
      )
      expect(published).toEqual(expect.arrayContaining([...tracks]))
      expect(localParticipant.attributes).toEqual({
        [picture.sid ?? '']: sound.sid
      })
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('ends it silently when the user stopped it before the reconnect', async () => {
      const { localParticipant, tracks } = await loseShare()
      const [picture, sound] = tracks
      localParticipant.publishTrack.mockClear()

      picture.end()
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(sound.stopped).toBe(true)

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.publishTrack).not.toHaveBeenCalled()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('stops it without publishing it when LiveKit had stopped its video', async () => {
      const { localParticipant, tracks } = await loseShare()
      const [picture, sound] = tracks
      picture.stop()
      localParticipant.publishTrack.mockClear()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(localParticipant.publishTrack).not.toHaveBeenCalled()
      expect(sound.stopped).toBe(true)
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })

    it('stops it when LiveKit had stopped its sound', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { tracks } = await loseShare()
      const [picture, sound] = tracks
      sound.stop()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(picture.stopped).toBe(true)
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })

    it('stops it and tells the user when it fails again', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { tracks } = await loseShare()
      failToPublish()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(tracks.map(t => t.stopped)).toEqual([true, true])
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })
  })

  it('plays the sounds of joining and leaving only for others, not for my own reconnect', async () => {
    const other = { identity: 'other_device', attributes: {} }
    await join('a')
    const { played } = at(fake.FakeMixer.instances, 0)
    const connect = () => {
      room(0).remoteParticipants.set(other.identity, other)
      room(0).emit(RoomEvent.ParticipantConnected, other)
    }
    const disconnect = () => {
      room(0).remoteParticipants.delete(other.identity)
      room(0).emit(RoomEvent.ParticipantDisconnected, other)
    }
    played.length = 0

    connect()
    await settle()
    expect(played).toEqual(['qall_joined'])

    // 完全な再接続では、全員の退出が届いてから再接続中になる
    disconnect()
    room(0).state = 'reconnecting'
    await settle()
    // つながり直すと、一覧を取り直した後に全員の参加が届く
    room(0).state = 'connected'
    room(0).remoteParticipants.set(other.identity, other)
    room(0).emit(RoomEvent.Reconnected)
    connect()
    await settle()
    expect(played).toEqual(['qall_joined'])

    disconnect()
    await settle()
    expect(played).toEqual(['qall_joined', 'qall_left'])
  })

  it('lists everyone connected until they leave, with or without a track', async () => {
    const other = { identity: 'other_device', attributes: {} }
    const me = { identity: 'me_device', isLocal: true, canPublish: true }
    await join('a')
    expect(sdk.participants.value).toEqual([me])

    room(0).remoteParticipants.set(other.identity, other)
    room(0).emit(RoomEvent.ParticipantConnected, other)
    expect(sdk.participants.value).toEqual([
      me,
      { identity: 'other_device', isLocal: false, canPublish: false }
    ])

    room(0).remoteParticipants.delete(other.identity)
    room(0).emit(RoomEvent.ParticipantDisconnected, other)
    expect(sdk.participants.value).toEqual([me])
  })

  it('does not treat a sound effect as someone who joins and leaves', async () => {
    const effect = { identity: 'soundboard-1', attributes: {} }
    await join('a')
    const { played } = at(fake.FakeMixer.instances, 0)
    played.length = 0

    room(0).remoteParticipants.set(effect.identity, effect)
    room(0).emit(RoomEvent.ParticipantConnected, effect)
    expect(sdk.participants.value).toEqual([
      { identity: 'me_device', isLocal: true, canPublish: true }
    ])
    room(0).remoteParticipants.delete(effect.identity)
    room(0).emit(RoomEvent.ParticipantDisconnected, effect)
    await settle()

    expect(played).toEqual([])
  })

  it('does not share a screen whose video had ended before the share began', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    video.stop()
    const { publishTrack } = room(0).localParticipant
    publishTrack.mockClear()

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)
    expect(publishTrack).not.toHaveBeenCalled()
    expect(audio.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when only the audio of a screen share ends', () => {
    const prepareShare = () => {
      const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
      const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
      vi.mocked(createLocalScreenTracks).mockResolvedValue([
        video,
        audio
      ] as never)
      return { video, audio }
    }
    /** 終わったトラックは公開できない */
    const rejectEnded = () => {
      const { publishTrack } = room(0).localParticipant
      const publish = publishTrack.getMockImplementation()
      publishTrack.mockImplementation(async track => {
        if (!publish || track.stopped) throw new Error('the track has ended')
        return publish(track)
      })
    }
    const publishedKinds = () =>
      Array.from(
        room(0).localParticipant.trackPublications.values(),
        p => (p as { source: string }).source
      ).filter(source => source.startsWith('screen_share'))

    it.each([
      ['while it is published', true],
      ['while it is not published', false]
    ])(
      'republishes the video after a reconnect when it ended %s',
      async (_, isPublishedThen) => {
        await join('a')
        const { video, audio } = prepareShare()
        await sdk.addScreenShareTrack()
        rejectEnded()
        const { localParticipant } = room(0)

        if (isPublishedThen) await localParticipant.unpublishTrack(audio)
        await localParticipant.unpublishTrack(video, false)
        await localParticipant.unpublishTrack(audio, false)
        audio.end()
        localParticipant.publishTrack.mockClear()
        room(0).emit(RoomEvent.Reconnected)
        await settle()

        expect(localParticipant.publishTrack).toHaveBeenCalledOnce()
        expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
        expect(video.stopped).toBe(false)
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(toast.addErrorToast).not.toHaveBeenCalled()

        await sdk.stopScreenShare()
        expect(video.stopped).toBe(true)
        expect(sdk.isScreenSharing.value).toBe(false)
      }
    )

    it.each([
      ['before', 'video'],
      ['just after', 'audio']
    ])(
      'goes on sharing the video when it ends %s it is published',
      async (_, kind) => {
        await join('a')
        const { audio } = prepareShare()
        const { publishTrack } = room(0).localParticipant
        const publish = publishTrack.getMockImplementation()
        publishTrack.mockImplementation(async track => {
          const publication = await publish?.(track)
          if (track.kind === kind) {
            audio.end()
            await room(0).localParticipant.unpublishTrack(audio)
          }
          return publication as never
        })

        await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
        expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(room(0).localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('shares the video when it had ended before the share began', async () => {
      await join('a')
      const { audio } = prepareShare()
      audio.stop()

      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('goes on sharing the video when it ends while it is being published', async () => {
      await join('a')
      const { video, audio } = prepareShare()
      const { publishTrack } = room(0).localParticipant
      const publish = publishTrack.getMockImplementation()
      publishTrack.mockImplementation(async track => {
        if (track !== audio) return publish?.(track) as never
        audio.end()
        throw new Error('the track has ended')
      })

      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
      expect(video.stopped).toBe(false)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('stops a screen share LiveKit could not republish when leaving', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    await localParticipant.unpublishTrack(video, false)
    await localParticipant.unpublishTrack(audio, false)

    await sdk.leaveRoom({ silent: true })

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
  })

  it.each([
    ['', undefined],
    [' even if the withdrawal fails', 'reject' as const]
  ])(
    'withdraws a stopped track that LiveKit republishes%s',
    async (_, mode) => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      await sdk.addCameraTrack(undefined, 'original')
      const { localParticipant } = room(0)
      const published = Array.from(
        localParticipant.trackPublications.values(),
        p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
      ).find(t => t.kind === 'video')
      if (!published) throw new Error('camera is not published')

      // 公開し直しの途中で止めると、止まったトラックが公開される
      await localParticipant.unpublishTrack(published, false)
      await sdk.stopCamera()
      fake.faults.counts.clear()
      if (mode) fake.faults.target = { op: 'unpublishTrack', index: 1, mode }
      const warn = vi.spyOn(console, 'warn').mockReturnValue()
      onTestFinished(() => warn.mockRestore())
      await localParticipant.publishTrack(published)

      await vi.waitFor(() =>
        expect(
          Array.from(localParticipant.trackPublications.values()).some(
            p => (p as { kind: string }).kind === 'video'
          )
        ).toBe(false)
      )
      await settle()
      expect(sdk.isCameraOn.value).toBe(false)
      expect(warn).toHaveBeenCalledTimes(mode ? 1 : 0)
    }
  )

  it('does not report a fallback microphone that is not used', async () => {
    rtcSettings.audioInputDeviceId.value = 'missing'
    const fallback = defer<unknown>()
    getUserMedia.mockImplementation(
      async (constraints: { audio: MediaTrackConstraints }) => {
        if (constraints.audio.deviceId) {
          throw new DOMException('missing', 'OverconstrainedError')
        }
        return fallback.promise
      }
    )
    try {
      const joining = sdk.joinRoom('a')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
      await sdk.leaveRoom()
      fallback.resolve(microphone())
      await joining
      await settle()
      expect(addInfoToast).not.toHaveBeenCalled()

      getUserMedia.mockImplementation(
        async (constraints: { audio: MediaTrackConstraints }) => {
          if (constraints.audio.deviceId) {
            throw new DOMException('missing', 'OverconstrainedError')
          }
          return microphone()
        }
      )
      await join('b')
      expect(addInfoToast).toHaveBeenCalledOnce()
    } finally {
      rtcSettings.audioInputDeviceId.value = ''
    }
  })

  it('does not ask for the default microphone after leaving', async () => {
    rtcSettings.audioInputDeviceId.value = 'missing'
    let rejectSelected: (e: unknown) => void = () => undefined
    const selected = new Promise((_, reject) => {
      rejectSelected = reject
    })
    getUserMedia.mockImplementation(
      async (constraints: { audio: MediaTrackConstraints }) =>
        constraints.audio.deviceId ? selected : microphone()
    )
    try {
      const joining = sdk.joinRoom('a')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
      await sdk.leaveRoom()
      rejectSelected(new DOMException('missing', 'NotFoundError'))

      await joining
      await settle()
      expect(getUserMedia).toHaveBeenCalledOnce()
    } finally {
      rtcSettings.audioInputDeviceId.value = ''
    }
  })

  it('reports a denied camera when the background is a screen', async () => {
    await join('a')
    const screen = new fake.FakeTrack('video')
    getDisplayMedia.mockResolvedValue(screenOf(screen))
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        if (constraints.video)
          throw new DOMException('denied', 'NotAllowedError')
        return microphone()
      }
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(screen.stopped).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'カメラの使用が許可されていません。ブラウザの設定を確認してください'
    )
  })

  it.each(['OverconstrainedError', 'NotFoundError'])(
    'does not use another camera when the chosen one is gone (%s)',
    async name => {
      await join('a')
      const screen = new fake.FakeTrack('video')
      // 背景の画面を選んでいる間に、選んだカメラが外れた
      getDisplayMedia.mockResolvedValue(screenOf(screen))
      getUserMedia.mockImplementation(
        async ({ video }: MediaStreamConstraints) => {
          const { deviceId } = Object(video)
          if (deviceId?.exact === 'desk') throw new DOMException('', name)
          return {
            getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
          }
        }
      )

      const onOpened = vi.fn()
      await expect(
        sdk.addCameraTrack('desk', 'screen', undefined, onOpened)
      ).resolves.toBe(false)

      expect(onOpened).not.toHaveBeenCalled()
      expect(getUserMedia).toHaveBeenLastCalledWith({
        video: { deviceId: { exact: 'desk' } }
      })
      expect(screen.stopped).toBe(true)
      expect(sdk.isCameraOn.value).toBe(false)
      expect(fake.log).not.toContain('room1.publish video')
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('カメラが見つからない')
      )
    }
  )

  it('lets the browser choose the camera while its ID is not known', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })

    const onOpened = vi.fn()
    await expect(
      sdk.addCameraTrack('', 'original', undefined, onOpened)
    ).resolves.toBe(true)

    expect(getUserMedia).toHaveBeenLastCalledWith({ video: true })
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
  })

  it('tells which camera was opened even if it is lost while being published', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
    const { publishTrack } = room(0).localParticipant
    publishTrack.mockClear()
    publishTrack.mockReturnValueOnce(new Promise(() => undefined))
    const onOpened = vi.fn()
    const starting = sdk.addCameraTrack('', 'original', undefined, onOpened)
    await vi.waitFor(() => expect(publishTrack).toHaveBeenCalled())

    camera.end()

    await expect(starting).resolves.toBe(false)
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
  })

  it('stays silent when the screen picker for the background is closed', async () => {
    await join('a')
    getDisplayMedia.mockRejectedValue(
      new DOMException('closed', 'NotAllowedError')
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })
})

describe('useLiveKitSDK with injected failures', () => {
  type FakeTrackInstance = InstanceType<typeof fake.FakeTrack>
  const isCamera = (t: FakeTrackInstance) => t.source === 'camera'
  const isScreen = (t: FakeTrackInstance) => t.source.startsWith('screen_share')
  const image = new File(['x'], 'background.png', { type: 'image/png' })
  const video = new File(['x'], 'background.mp4', { type: 'video/mp4' })
  const tick = () => new Promise(r => setImmediate(r))
  const ticks = async (count: number) => {
    for (let i = 0; i < count; i++) await tick()
  }

  /** 公開している表示の状態すべて。状態が増えても、そのまま確かめる対象になる */
  const readView = () =>
    Object.fromEntries(
      Object.entries(sdk).flatMap(([name, state]) => {
        if (!isRef(state)) return []
        const value: unknown = state.value
        if (value instanceof Map) {
          return [[name, Array.from(value.keys())]]
        }
        return [[name, Array.isArray(value) ? [...value] : value]]
      })
    )
  const emptyView = readView()
  /** 返ってこない操作は待たずに次へ進む。返ってきたか */
  const step = async (run: () => Promise<unknown>) => {
    const running = run().catch(() => undefined)
    let waited = 0
    let settled = false
    void running.then(() => {
      settled = true
    })
    while (!settled && waited++ < 20) await tick()
    return settled
  }

  const reset = () => {
    fake.FakeRoom.instances.length = 0
    fake.FakeMixer.instances.length = 0
    fake.FakeAudioContext.instances.length = 0
    fake.FakeProcessor.instances.length = 0
    fake.FakeTrack.instances.length = 0
    fake.borrowed.clear()
    fake.faults.counts.clear()
    fake.log.length = 0
    vi.clearAllMocks()
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        await fake.checkpoint('getUserMedia')
        return constraints.video
          ? { getVideoTracks: () => [new fake.FakeTrack('video', 'camera')] }
          : microphone()
      }
    )
    vi.mocked(createLocalScreenTracks).mockImplementation(async () => {
      await fake.checkpoint('createLocalScreenTracks')
      return [
        new fake.FakeTrack('video', Track.Source.ScreenShare),
        new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
      ] as never
    })
  }

  const equals = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b)

  type Resource = { label: string; isReleased: () => boolean }
  /** これまでに取ったもの */
  const listResources = (): Map<unknown, Resource> =>
    new Map<unknown, Resource>([
      ...fake.FakeTrack.instances.map(
        t =>
          [
            t,
            { label: `${t.kind} ${t.source}`, isReleased: () => t.stopped }
          ] as const
      ),
      ...fake.FakeProcessor.instances.map(
        p => [p, { label: 'processor', isReleased: () => p.stopped }] as const
      ),
      ...fake.FakeAudioContext.instances.map(
        c =>
          [c, { label: 'audio context', isReleased: () => c.closed }] as const
      ),
      ...fake.FakeRoom.instances.map(
        r =>
          [
            r,
            {
              label: r.name,
              // 切断できなければ、サーバーが気づくまでつながったままになる
              isReleased: () =>
                !r.isConnected || fake.faults.target?.op === 'disconnect'
            }
          ] as const
      ),
      ...Array.from(
        fake.borrowed,
        ([key, label]) =>
          [key, { label, isReleased: () => !fake.borrowed.has(key) }] as const
      )
    ])
  const findUnreleased = (except = new Map<unknown, Resource>()) =>
    Array.from(listResources())
      .filter(([key, r]) => !except.has(key) && !r.isReleased())
      .map(([, r]) => `leaving releases every resource (${r.label})`)

  /** 一通り操作して、守るべきことが破れた箇所を返す */
  const runScenario = async () => {
    const violations: string[] = []
    const expectThat = (label: string, holds: boolean) => {
      if (!holds) violations.push(label)
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await step(() => sdk.joinRoom('a'))
      // マイクと効果音は、参加した後に用意する
      await ticks(20)
      const cameraSettled = await step(() =>
        sdk.addCameraTrack(undefined, 'file', image)
      )
      expectThat(
        'the camera start ends once it settles',
        sdk.isCameraStarting.value === !cameraSettled
      )
      const shareSettled = await step(() => sdk.addScreenShareTrack())
      expectThat(
        'the screen share start ends once it settles',
        sdk.isScreenShareStarting.value === !shareSettled
      )
      const current = fake.FakeRoom.instances[0]
      // LiveKitは、公開し直しが終わるまで、つながり直したと知らせない
      const isReconnected =
        !!current && (await step(() => current.republishAllTracks()))
      if (isReconnected) current.emit(RoomEvent.Reconnected)
      await ticks(20)
      // 公開が返ってこなければ、1回目で取り消し、2回目で使えるようになる
      for (let i = 0; i < 3 && !sdk.isMicOn.value; i++) {
        await step(() => sdk.toggleMicTrack())
      }
      expectThat(
        'the microphone can be turned on after a failure',
        sdk.isMicOn.value || !sdk.session.value?.joined.value
      )
      const microphoneInUse: unknown = sdk.session.value?.microphone?.track
      expectThat(
        'the microphone shown as on is live and published',
        !isReconnected ||
          !sdk.isMicOn.value ||
          fake.FakeTrack.instances.some(
            t =>
              t === microphoneInUse &&
              !t.stopped &&
              current?.localParticipant.trackPublications.has(t.sid ?? '')
          )
      )

      await step(() => sdk.stopCamera())
      expectThat(
        'stopCamera stops every camera',
        fake.FakeTrack.instances.filter(isCamera).every(t => t.stopped)
      )
      expectThat(
        'stopCamera stops every processor',
        fake.FakeProcessor.instances.every(p => p.stopped)
      )
      expectThat('stopCamera turns the camera off', !sdk.isCameraOn.value)
      expectThat(
        'stopCamera ends the camera start',
        !sdk.isCameraStarting.value
      )

      await step(() => sdk.addCameraTrack(undefined, 'file', video))
      await step(() => sdk.stopScreenShare())
      // 取り下げが返ってこないときは、待ちを打ち切ってから対応を消す
      await vi.advanceTimersByTimeAsync(3000)
      expectThat(
        'stopScreenShare stops every screen share track',
        fake.FakeTrack.instances.filter(isScreen).every(t => t.stopped)
      )
      expectThat(
        'stopScreenShare turns sharing off',
        !sdk.isScreenSharing.value
      )
      expectThat(
        'stopScreenShare ends the screen share start',
        !sdk.isScreenShareStarting.value
      )
      // 消す更新そのものが失敗したときは残りうる
      const clearingFailed =
        fake.faults.target?.op === 'setAttributes' &&
        fake.faults.target.mode !== 'late'
      expectThat(
        'stopScreenShare leaves no pairing',
        clearingFailed ||
          Object.keys(current?.localParticipant.attributes ?? {}).length === 0
      )

      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
      violations.push(...findUnreleased())
      const view = readView()
      for (const name of Object.keys(emptyView)) {
        expectThat(
          `leaving resets ${name}`,
          equals(view[name], emptyView[name])
        )
      }
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  /** 通話の操作のどこかが返ってこない間に、次の通話へ移る。次の通話に触れた箇所を返す */
  const runSwitch = async () => {
    const violations: string[] = []
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const operations = [
        () => sdk.joinRoom('a'),
        () => ticks(20),
        () => sdk.addCameraTrack(undefined, 'file', image),
        () => sdk.addScreenShareTrack(),
        async () => fake.FakeRoom.instances[0]?.republishAllTracks(),
        () => sdk.stopCamera(),
        () => sdk.addCameraTrack(undefined, 'file', video),
        () => sdk.stopScreenShare()
      ]
      for (const operation of operations) {
        if (fake.faults.fired) break
        await step(operation)
      }

      const previous = listResources()
      await step(() => sdk.joinRoom('b'))
      await ticks(20)
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.addScreenShareTrack())
      const next = fake.FakeRoom.instances.at(-1)
      const speaker = { identity: 'speaker_b', attributes: {} }
      next?.remoteParticipants.set(speaker.identity, speaker)
      next?.emit(RoomEvent.ActiveSpeakersChanged, [speaker])
      const current = new Map(
        Array.from(listResources()).filter(([key]) => !previous.has(key))
      )
      const read = () => ({
        view: JSON.stringify(readView()),
        published: JSON.stringify([
          ...(next?.localParticipant.trackPublications.keys() ?? [])
        ]),
        attributes: JSON.stringify(next?.localParticipant.attributes),
        released: JSON.stringify(
          Array.from(current.values(), r => [r.label, r.isReleased()])
        ),
        toasts: toast.addErrorToast.mock.calls.length
      })
      const before = read()
      if (next?.name !== 'room2' || !next.isConnected) {
        violations.push('the next call did not start')
      }

      fake.faults.release()
      await ticks(30)
      await vi.runAllTimersAsync()
      await ticks(10)

      const after = read()
      for (const key of [
        'view',
        'published',
        'attributes',
        'released',
        'toasts'
      ] as const) {
        if (after[key] !== before[key]) {
          violations.push(`${key}: ${before[key]} -> ${after[key]}`)
        }
      }
      violations.push(...findUnreleased(current))
      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  /** 発言権限の取り消しと付け直しを繰り返して、守るべきことが破れた箇所を返す */
  const runWebinarScenario = async () => {
    const violations: string[] = []
    const expectThat = (label: string, holds: boolean) => {
      if (!holds) violations.push(label)
    }
    const settle = async () => {
      for (let i = 0; i < 20; i++) await tick()
    }
    const setCanPublish = async (canPublish: boolean) => {
      const target = fake.FakeRoom.instances[0]
      // つながらなかった通話には届かない
      if (!target?.isConnected) return false
      const previous = target.localParticipant.permissions
      target.localParticipant.permissions = { canPublish }
      target.emit(
        RoomEvent.ParticipantPermissionsChanged,
        previous,
        target.localParticipant
      )
      await settle()
      return true
    }
    const expectRevoked = (when: string) => {
      fake.FakeTrack.instances
        .filter(t => !t.stopped)
        .forEach(t =>
          violations.push(`${when} stops every track (${t.kind} ${t.source})`)
        )
      expectThat(
        `${when} closes the microphone contexts`,
        microphoneContexts().every(c => c.closed)
      )
      expectThat(
        `${when} turns everything off`,
        !sdk.isMicOn.value &&
          !sdk.isCameraOn.value &&
          !sdk.isScreenSharing.value &&
          !sdk.isMicStarting.value &&
          !sdk.isCameraStarting.value &&
          !sdk.isScreenShareStarting.value
      )
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await step(() => sdk.joinRoom('a'))
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.addScreenShareTrack())
      if (await setCanPublish(false)) expectRevoked('revoking')

      // 付け直してマイクを始めた直後、公開を待たずに取り消す
      if (await setCanPublish(true)) void sdk.toggleMicTrack()
      if (await setCanPublish(false)) expectRevoked('revoking during a start')

      if (await setCanPublish(true)) await step(() => sdk.toggleMicTrack())
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
      fake.FakeTrack.instances
        .filter(t => !t.stopped)
        .forEach(t =>
          violations.push(`leaving stops every track (${t.kind} ${t.source})`)
        )
      expectThat(
        'leaving closes every audio context',
        fake.FakeAudioContext.instances.every(c => c.closed)
      )
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  beforeAll(() => {
    stubBrowserApis()
    vi.stubGlobal('AudioContext', fake.FakeAudioContext)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        getUserMedia,
        getDisplayMedia,
        enumerateDevices: async () => []
      })
    })
  })

  afterAll(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['calls', runScenario],
    ['webinar permission changes', runWebinarScenario]
  ])(
    'keeps every guarantee in %s when any LiveKit or media call fails or hangs',
    async (_, scenario) => {
      reset()
      fake.faults.target = undefined
      const clean = await scenario()
      expect(clean).toEqual([])
      const callCounts = new Map(fake.faults.counts)
      expect(callCounts.size).toBeGreaterThan(5)

      const findings: string[] = []
      for (const [op, count] of callCounts) {
        for (let index = 1; index <= count; index++) {
          const modes = [
            'reject',
            'rejectTwice',
            'hang',
            ...(fake.faults.lateOps.has(op) ? (['late'] as const) : []),
            ...(fake.faults.stopOps.has(op) ? (['stop'] as const) : [])
          ] as const
          for (const mode of modes) {
            reset()
            fake.faults.target = { op, index, mode }
            fake.faults.fired = false
            const violations = await scenario()
            if (!fake.faults.fired) {
              violations.push('the fault was not injected')
            }
            findings.push(
              ...violations.map(v => `${op}#${index} ${mode}: ${v}`)
            )
          }
        }
      }
      fake.faults.target = undefined
      expect(findings).toEqual([])
    }
  )

  it('does not touch the next call wherever the previous one was left', async () => {
    reset()
    fake.faults.target = undefined
    fake.faults.fired = false
    await runScenario()
    const callCounts = new Map(fake.faults.counts)

    const findings: string[] = []
    let switched = 0
    for (const [op, count] of callCounts) {
      for (let index = 1; index <= count; index++) {
        reset()
        fake.faults.target = { op, index, mode: 'hold' }
        fake.faults.fired = false
        const violations = await runSwitch()
        if (fake.faults.fired) switched++
        findings.push(...violations.map(v => `${op}#${index}: ${v}`))
      }
    }
    fake.faults.target = undefined
    expect(findings).toEqual([])
    expect(switched).toBeGreaterThan(20)
  })
})
