import type * as LiveKit from 'livekit-client'
import { RoomEvent, Track } from 'livekit-client'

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

  class FakeTrack {
    kind: string
    source: string
    sid?: string
    stopped = false
    isUserProvided = true
    constructor(kind: string, source = 'unknown') {
      this.kind = kind
      this.source = source
    }
    stop() {
      this.stopped = true
    }
    get mediaStreamTrack() {
      return { readyState: this.stopped ? 'ended' : 'live' }
    }
    mute = vi.fn(async () => undefined)
    unmute = vi.fn(async () => undefined)
    restartTrack = vi.fn(async () => undefined)
  }

  class FakeRoom {
    static instances: FakeRoom[] = []
    readonly name = `room${FakeRoom.instances.length + 1}`
    handlers = new Map<string, Handler[]>()
    connecting = Promise.resolve()
    remoteParticipants = new Map()
    metadata = ''
    setAttributesGate: Promise<void> | undefined
    publishGate: Promise<void> | undefined
    localParticipant = {
      identity: 'me_device',
      permissions: { canPublish: true },
      attributes: {} as Record<string, string>,
      trackPublications: new Map<string, unknown>(),
      getTrackPublication: (source: string) =>
        Array.from(this.localParticipant.trackPublications.values()).find(
          p => (p as { source: string }).source === source
        ),
      setAttributes: vi.fn(async (attributes: Record<string, string>) => {
        await this.setAttributesGate
        log.push(`${this.name}.setAttributes ${JSON.stringify(attributes)}`)
        Object.entries(attributes).forEach(([key, value]) => {
          if (value === '') delete this.localParticipant.attributes[key]
          else this.localParticipant.attributes[key] = value
        })
      }),
      publishTrack: vi.fn(async (track: FakeTrack) => {
        await this.publishGate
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
      }),
      publishData: vi.fn(async () => undefined)
    }
    constructor() {
      FakeRoom.instances.push(this)
    }
    on(event: string, handler: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
      return this
    }
    emit(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.forEach(handler => handler(...args))
    }
    /**
     * 再接続でLiveKitがするように、止めずに外して同じトラックを公開し直す。
     * 自前でないマイクやカメラは取り直す
     */
    async republishAllTracks() {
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
    prepareConnection = vi.fn(async () => undefined)
    async connect() {
      await this.connecting
      log.push(`${this.name}.connected`)
    }
    async disconnect() {
      log.push(`${this.name}.disconnect`)
    }
  }

  class FakeMixer {
    static instances: FakeMixer[] = []
    endSound: Promise<void> | undefined
    played: string[] = []
    initializePromise = Promise.resolve()
    constructor() {
      FakeMixer.instances.push(this)
    }
    async playFileSource(key: string) {
      this.played.push(key)
      if (key === 'qall_end') await this.endSound
    }
    setMasterVolume = vi.fn()
  }

  class FakeAudioContext {
    static instances: FakeAudioContext[] = []
    closed = false
    constructor() {
      FakeAudioContext.instances.push(this)
    }
    async close() {
      this.closed = true
    }
    createMediaStreamSource() {
      return { connect: () => undefined }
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
    async startProcessing() {
      return {}
    }
    stopProcessing() {
      this.stopped = true
    }
  }

  return {
    log,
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
    LocalAudioTrack: class extends fake.FakeTrack {
      constructor(_track: unknown, _constraints: unknown, userProvided = true) {
        super('audio')
        this.isUserProvided = userProvided
      }
    },
    LocalVideoTrack: class extends fake.FakeTrack {
      constructor() {
        super('video')
      }
    },
    createLocalScreenTracks: vi.fn()
  }
})
vi.mock('@shiguredo/virtual-background', () => ({
  VirtualBackgroundProcessor: fake.FakeProcessor
}))
vi.mock('/@/lib/apis', () => ({
  default: {
    getQallEndpoints: async () => ({ data: { endpoint: 'wss://example' } }),
    getLiveKitToken: async () => ({ data: { token: 'token' } })
  }
}))
vi.mock('/@/lib/dom/browser', () => ({ checkAudioWorkletSupport: () => false }))
vi.mock('/@/lib/qall/audio', () => ({
  setAudioContextSinkId: vi.fn(async () => 'applied')
}))
vi.mock('/@/lib/qall/livekitLogger', () => ({
  configureLiveKitLogger: () => undefined
}))
vi.mock('/@/lib/webrtc/AudioStreamMixer', () => ({ default: fake.FakeMixer }))
vi.mock('/@/lib/webrtc/ExtendedAudioContext', () => ({
  default: fake.FakeAudioContext
}))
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
  addInfoToast: vi.fn()
}))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))

const { createLocalScreenTracks } = await import('livekit-client')
const { setAudioContextSinkId } = await import('/@/lib/qall/audio')
const { useRtcSettings } = await import('/@/store/app/rtcSettings')
const rtcSettings = useRtcSettings()
const { addInfoToast } = toast
const { useLiveKitSDK } = await import('/@/composables/qall/useLiveKitSDK')
const sdk = useLiveKitSDK()

const getUserMedia = vi.fn()
const getDisplayMedia = vi.fn()

const microphone = () => ({
  getTracks: () => [new fake.FakeTrack('audio')],
  getAudioTracks: () => [new fake.FakeTrack('audio')]
})

const at = <T>(items: T[], index: number) => {
  const item = items.at(index)
  if (!item) throw new Error(`item ${index} is not created`)
  return item
}
const room = (index: number) => at(fake.FakeRoom.instances, index)

describe('useLiveKitSDK sessions', () => {
  beforeAll(() => {
    vi.stubGlobal('AudioContext', fake.FakeAudioContext)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, getDisplayMedia }
    })
  })

  beforeEach(() => {
    fake.FakeRoom.instances.length = 0
    fake.FakeMixer.instances.length = 0
    fake.FakeAudioContext.instances.length = 0
    fake.FakeProcessor.instances.length = 0
    fake.log.length = 0
    vi.clearAllMocks()
    getUserMedia.mockReset()
    getUserMedia.mockImplementation(async () => microphone())
  })

  afterEach(async () => {
    await sdk.leaveRoom({ silent: true })
  })

  it('disconnects a room that finished connecting after the leave', async () => {
    const connecting = defer()
    const joining = sdk.joinRoom('channel')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    room(0).connecting = connecting.promise

    await sdk.leaveRoom()
    connecting.resolve()

    await expect(joining).resolves.toBe(false)
    expect(fake.log.at(-1)).toBe('room1.disconnect')
  })

  it('does not let an old leave touch the next call', async () => {
    await expect(sdk.joinRoom('a')).resolves.toBe(true)
    const mixerA = at(fake.FakeMixer.instances, 0)
    const endSound = defer()
    mixerA.endSound = endSound.promise

    const leaving = sdk.leaveRoom()
    await expect(sdk.joinRoom('b')).resolves.toBe(true)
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
    const contextsOfB = fake.FakeAudioContext.instances.slice(-2)
    expect(contextsOfB.every(c => !c.closed)).toBe(true)
  })

  it('does not carry the speakers over to the next call', async () => {
    await sdk.joinRoom('a')
    room(0).emit(RoomEvent.ActiveSpeakersChanged, [
      { identity: 'other_device' }
    ])
    expect(sdk.speakerIdentities.value).toHaveLength(1)

    await sdk.leaveRoom()
    await sdk.joinRoom('b')
    room(0).emit(RoomEvent.ActiveSpeakersChanged, [
      { identity: 'other_device' }
    ])

    expect(sdk.speakerIdentities.value).toEqual([])
  })

  it('keeps a pending camera start to the call it began in', async () => {
    await sdk.joinRoom('a')
    const camera = defer<{ getVideoTracks: () => unknown[] }>()
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video ? camera.promise : microphone()
    )
    const starting = sdk.addCameraTrack(undefined, 'original')
    expect(sdk.isCameraStarting.value).toBe(true)

    await sdk.leaveRoom()
    await sdk.joinRoom('b')
    expect(sdk.isCameraStarting.value).toBe(false)

    const cameraTrack = new fake.FakeTrack('video', 'camera')
    camera.resolve({ getVideoTracks: () => [cameraTrack] })
    await expect(starting).resolves.toBe(false)

    expect(cameraTrack.stopped).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish video'))).toEqual([])
  })

  it('stops the screen share audio stopped before its attribute is set', async () => {
    await sdk.joinRoom('a')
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
    await expect(starting).resolves.toBe(false)

    expect(audio.sid).toBeDefined()
    expect(
      room(0).localParticipant.trackPublications.has(audio.sid ?? '')
    ).toBe(false)
    expect(fake.log).toContain(
      `room1.setAttributes ${JSON.stringify({ [video.sid ?? '']: '' })}`
    )
  })

  it('releases the media of a camera that is on when leaving', async () => {
    await sdk.joinRoom('a')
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
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled())

    await sdk.leaveRoom()
    expect(fake.FakeAudioContext.instances).toHaveLength(1)
    expect(fake.FakeAudioContext.instances[0]?.closed).toBe(true)
    acquiring.resolve({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    })

    await expect(joining).resolves.toBe(false)
    expect(microphoneTrack.stopped).toBe(true)
    expect(fake.FakeAudioContext.instances.every(c => c.closed)).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toEqual([])
  })

  it('mutes the microphone of the current call', async () => {
    await sdk.joinRoom('a')
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    const { mute, unmute } = micPublication.track
    expect(sdk.isMicOn.value).toBe(true)

    await sdk.toggleMicTrack()
    expect(mute).toHaveBeenCalledOnce()
    sdk.isMicOn.value = false
    await sdk.toggleMicTrack()
    expect(unmute).toHaveBeenCalledOnce()
  })

  it('does not report the speaker of a call that has ended', async () => {
    await sdk.joinRoom('a')
    const mixerContextA: unknown = at(fake.FakeAudioContext.instances, -1)
    const result = defer<'applied' | 'failed'>()
    vi.mocked(setAudioContextSinkId).mockImplementation(async context =>
      context === mixerContextA ? result.promise : 'applied'
    )
    rtcSettings.audioOutputDeviceId.value = 'missing'
    await Promise.resolve()

    await sdk.leaveRoom()
    await sdk.joinRoom('b')
    result.resolve('failed')
    await vi.waitFor(() =>
      expect(vi.mocked(setAudioContextSinkId)).toHaveBeenCalledWith(
        mixerContextA,
        ''
      )
    )
    await new Promise(r => setTimeout(r, 0))

    expect(addInfoToast).not.toHaveBeenCalled()
    rtcSettings.audioOutputDeviceId.value = ''
  })

  const setCanPublish = (index: number, canPublish: boolean) => {
    const target = room(index)
    target.localParticipant.permissions = { canPublish }
    target.emit(
      RoomEvent.ParticipantPermissionsChanged,
      undefined,
      target.localParticipant
    )
  }

  it('releases the microphone when the speaking permission is revoked', async () => {
    const microphoneTrack = new fake.FakeTrack('audio')
    getUserMedia.mockImplementation(async () => ({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    }))
    await sdk.joinRoom('a')
    const micContext = at(fake.FakeAudioContext.instances, 0)

    setCanPublish(0, false)

    expect(sdk.canPublish.value).toBe(false)
    expect(sdk.isMicOn.value).toBe(false)
    expect(microphoneTrack.stopped).toBe(true)
    await vi.waitFor(() => expect(micContext.closed).toBe(true))
    expect(fake.log).toContain('room1.unpublish audio')
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
  })

  it('stops the video when the speaking permission is revoked', async () => {
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.joinRoom('a')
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

  it('stops the screen share locally before withdrawing it on revoke', async () => {
    await sdk.joinRoom('a')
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
    await sdk.joinRoom('a')
    await sdk.addCameraTrack(undefined, 'original')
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

  it('does not publish a microphone revoked while it is acquired', async () => {
    await sdk.joinRoom('a')
    setCanPublish(0, false)
    await vi.waitFor(() =>
      expect(room(0).localParticipant.trackPublications.size).toBe(0)
    )
    const microphoneTrack = new fake.FakeTrack('audio')
    const acquiring = defer<unknown>()
    getUserMedia.mockImplementation(async () => acquiring.promise)

    setCanPublish(0, true)
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled())
    setCanPublish(0, false)
    acquiring.resolve({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    })

    await vi.waitFor(() => expect(microphoneTrack.stopped).toBe(true))
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
    // 参加時の1回だけ
    expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(1)
    const pendingContext = at(fake.FakeAudioContext.instances, -1)
    await vi.waitFor(() => expect(pendingContext.closed).toBe(true))
    expect(addInfoToast).not.toHaveBeenCalledWith(
      '発言権限が付与されました。マイクをオンにすると話せます'
    )
  })

  it('publishes one microphone when the permission is granted while connecting', async () => {
    const connecting = defer()
    const publishing = defer()
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const target = room(0)
    target.localParticipant.permissions = { canPublish: false }
    target.connecting = connecting.promise
    target.publishGate = publishing.promise
    await vi.waitFor(() => expect(target.prepareConnection).toHaveBeenCalled())

    setCanPublish(0, true)
    connecting.resolve()
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 0))
    publishing.resolve()
    await expect(joining).resolves.toBe(true)
    await vi.waitFor(() =>
      expect(target.localParticipant.trackPublications.size).toBe(1)
    )

    expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(1)
    // 権限が付いたときは、ミュートで始める
    expect(sdk.isMicOn.value).toBe(false)
    const micContexts = fake.FakeAudioContext.instances.slice(0, -1)
    expect(micContexts.filter(c => !c.closed)).toHaveLength(1)
  })

  it('keeps the media of tracks LiveKit republishes after a reconnect', async () => {
    await sdk.joinRoom('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'original')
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

  it('clears the resent screen share attribute when the share stops meanwhile', async () => {
    await sdk.joinRoom('a')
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
    await sdk.joinRoom('a')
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
    expect(toast.addErrorToast).toHaveBeenCalled()
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('keeps showing and can stop video LiveKit could not republish', async () => {
    await sdk.joinRoom('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'original')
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

  it('stops a screen share LiveKit could not republish when leaving', async () => {
    await sdk.joinRoom('a')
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

  it('withdraws a stopped track that LiveKit republishes', async () => {
    await sdk.joinRoom('a')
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
    await localParticipant.publishTrack(published)

    await vi.waitFor(() =>
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { kind: string }).kind === 'video'
        )
      ).toBe(false)
    )
    expect(sdk.isCameraOn.value).toBe(false)
  })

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
      await expect(joining).resolves.toBe(false)
      expect(addInfoToast).not.toHaveBeenCalled()

      getUserMedia.mockImplementation(
        async (constraints: { audio: MediaTrackConstraints }) => {
          if (constraints.audio.deviceId) {
            throw new DOMException('missing', 'OverconstrainedError')
          }
          return microphone()
        }
      )
      await sdk.joinRoom('b')
      expect(addInfoToast).toHaveBeenCalledOnce()
    } finally {
      rtcSettings.audioInputDeviceId.value = ''
    }
  })

  it('reports a denied camera when the background is a screen', async () => {
    await sdk.joinRoom('a')
    const screen = new fake.FakeTrack('video')
    getDisplayMedia.mockResolvedValue({ getTracks: () => [screen] })
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        if (constraints.video)
          throw new DOMException('denied', 'NotAllowedError')
        return microphone()
      }
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(screen.stopped).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalled()
  })

  it('stays silent when the screen picker for the background is closed', async () => {
    await sdk.joinRoom('a')
    getDisplayMedia.mockRejectedValue(
      new DOMException('closed', 'NotAllowedError')
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })
})
