import { RoomEvent, TrackEvent } from 'livekit-client'

type Handler = (...args: unknown[]) => void
export const log: string[] = []
let sidCounter = 0

/**
 * 指定した操作のn回目を失敗させるか、返ってこなくする。
 * lateは、効果が届いたあとに時間切れで失敗する。holdは、releaseするまで返ってこない。
 * rejectTwiceは、やり直しも失敗させる。stopは、つながらないまま待ったLiveKitのように、公開するトラックを止めて失敗する
 */
export const faults = {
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
export const checkpoint = async (op: string, track?: FakeTrack) => {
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
export const borrowed = new Map<unknown, string>()

export class FakeTrack {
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
    this.removeEventListener(type, this.onceListeners.get(listener) ?? listener)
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

export class FakeRoom {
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
      const publication = this.localParticipant.trackPublications.get(track.sid)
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
    this.emit(RoomEvent.LocalTrackPublished, publication, this.localParticipant)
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

export class FakeMixer {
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

export class FakeAudioContext {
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

export class FakeProcessor {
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

export const reset = () => {
  FakeRoom.instances.length = 0
  FakeMixer.instances.length = 0
  FakeAudioContext.instances.length = 0
  FakeProcessor.instances.length = 0
  FakeTrack.instances.length = 0
  borrowed.clear()
  faults.target = undefined
  faults.fired = false
  faults.counts.clear()
  log.length = 0
}
