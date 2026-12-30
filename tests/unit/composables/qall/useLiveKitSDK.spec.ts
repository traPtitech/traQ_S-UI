import { type LocalTrackPublication, RoomEvent, Track } from 'livekit-client'

import { useLiveKitSDK } from '/@/composables/qall/useLiveKitSDK'

const {
  Room: MockRoom,
  rooms,
  prepareConnection,
  connect,
  getUserMedia,
  setProcessor,
  addErrorToast
} = vi.hoisted(() => {
  const createParticipant = () => ({
    permissions: { canPublish: false },
    setAttributes: vi.fn(),
    publishTrack: vi.fn(),
    unpublishTrack: vi.fn()
  })

  const prepareConnection = vi.fn()
  const connect = vi.fn()

  class Room {
    localParticipant = createParticipant()
    remoteParticipants = new Map()
    prepareConnection = vi.fn(() => prepareConnection())
    connect = vi.fn(() => connect())
    disconnect = vi.fn()
    listeners = new Map<string, () => void>()

    constructor() {
      rooms.push(this)
    }

    on(event: string, listener: () => void) {
      this.listeners.set(event, listener)
      return this
    }

    off(event: string, listener: () => void) {
      if (this.listeners.get(event) === listener) this.listeners.delete(event)
      return this
    }
  }

  const rooms: Room[] = []

  return {
    Room,
    rooms,
    prepareConnection,
    connect,
    getUserMedia: vi.fn(),
    setProcessor: vi.fn(),
    addErrorToast: vi.fn()
  }
})

vi.mock('livekit-client', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Room: MockRoom,
  LocalVideoTrack: class {
    stop: () => void
    setProcessor = setProcessor

    constructor(track: MediaStreamTrack) {
      this.stop = track.stop
    }
  }
}))

vi.mock('@sapphi-red/web-noise-suppressor', () => ({}))
vi.mock('/@/lib/apis', () => ({
  default: {
    getQallEndpoints: () => ({ data: { endpoint: '' } }),
    getLiveKitToken: () => ({ data: { token: '' } })
  }
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast })
}))
vi.mock('/@/store/app/rtcSettings', () => ({
  useRtcSettings: () => ({
    masterVolume: { value: 1 },
    audioInputDeviceId: { value: '' }
  })
}))
vi.mock('/@/lib/webrtc/ExtendedAudioContext', () => ({
  default: class {
    close = vi.fn()
  }
}))
vi.mock('/@/lib/webrtc/AudioStreamMixer', () => ({
  default: class {
    constructor(readonly context: AudioContext) {}
    playFileSource = vi.fn()
  }
}))
vi.mock('/@/lib/webrtc/backgroundProcessor', () => ({
  createBackgroundProcessor: vi.fn()
}))

const sdk = useLiveKitSDK()

const join = async () => {
  expect(await sdk.joinRoom('room')).toBe(true)
  const room = rooms.at(-1)
  if (!room) throw new Error('Room was not created')

  room.localParticipant.permissions.canPublish = true
  return room
}

const cameraStream = () => {
  const stop = vi.fn()
  return { stop, getVideoTracks: () => [{ stop }] }
}

beforeEach(() => {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
})

afterEach(async () => {
  await sdk.leaveRoom()
  rooms.length = 0
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const startPendingJoin = async (step: typeof connect) => {
  const pending = Promise.withResolvers<void>()
  step.mockReturnValueOnce(pending.promise)
  const joining = sdk.joinRoom('old')
  await vi.waitFor(() => expect(step).toHaveBeenCalledOnce())

  const room = rooms[0]
  if (!room) throw new Error('Room was not created')

  return { room, joining, pending }
}

it('接続準備中にルームを切り替えた場合は古いルームに接続しない', async () => {
  const { room, joining, pending } = await startPendingJoin(prepareConnection)
  const current = await join()

  pending.resolve()
  const joined = await joining

  expect(room.connect).not.toHaveBeenCalled()
  expect(room.disconnect).toHaveBeenCalledOnce()
  expect(current.disconnect).not.toHaveBeenCalled()
  expect(joined).toBe(false)
})

it('切り替え後に古い接続が完了してもイベントを受け取らず、新しいルームを再初期化しない', async () => {
  const { room, joining, pending } = await startPendingJoin(connect)
  const current = await join()

  expect(room.listeners.size).toBe(0)
  pending.resolve()
  const joined = await joining

  expect(room.disconnect).toHaveBeenCalled()
  expect(room.localParticipant.setAttributes).not.toHaveBeenCalled()
  expect(current.localParticipant.setAttributes).toHaveBeenCalledOnce()
  expect(current.disconnect).not.toHaveBeenCalled()
  expect(joined).toBe(false)
})

it('切り替え後に古い接続が失敗しても新しいルームから退出しない', async () => {
  const { joining, pending } = await startPendingJoin(connect)
  const current = await join()

  pending.reject(new Error('cancelled'))
  const joined = await joining

  expect(current.disconnect).not.toHaveBeenCalled()
  expect(addErrorToast).not.toHaveBeenCalled()
  expect(joined).toBe(false)
})

it('マイク権限待ちに退出した場合は後から取得した音声を解放する', async () => {
  const close = vi.fn()
  vi.stubGlobal(
    'AudioContext',
    class {
      close = close
    }
  )

  const { room, joining, pending } = await startPendingJoin(prepareConnection)
  room.localParticipant.permissions.canPublish = true
  const stop = vi.fn()
  const mic = Promise.withResolvers<{
    getTracks: () => { stop: () => void }[]
  }>()
  getUserMedia.mockReturnValueOnce(mic.promise)
  pending.resolve()
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())

  await sdk.leaveRoom()
  expect(close).toHaveBeenCalledOnce()
  const current = await join()
  mic.resolve({ getTracks: () => [{ stop }] })
  expect(await joining).toBe(false)

  expect(stop).toHaveBeenCalledOnce()
  expect(current.localParticipant.publishTrack).not.toHaveBeenCalled()
  expect(current.localParticipant.setAttributes).toHaveBeenCalledOnce()
  expect(addErrorToast).not.toHaveBeenCalled()
})

it('退出前の権限要求が解決しても次のルームの追加処理を解除しない', async () => {
  const first = await join()
  const old = Promise.withResolvers<ReturnType<typeof cameraStream>>()
  const next = Promise.withResolvers<ReturnType<typeof cameraStream>>()
  getUserMedia
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(next.promise)
  const previous = sdk.addCameraTrack()
  await sdk.leaveRoom()

  const second = await join()
  const current = sdk.addCameraTrack()
  expect(getUserMedia).toHaveBeenCalledTimes(2)

  first.listeners.get(RoomEvent.Disconnected)?.()
  expect(sdk.isAddingCamera.value).toBe(true)

  const stream = cameraStream()
  old.resolve(stream)
  await previous

  expect(stream.stop).toHaveBeenCalledOnce()
  expect(first.localParticipant.publishTrack).not.toHaveBeenCalled()
  expect(sdk.isAddingCamera.value).toBe(true)

  await sdk.addCameraTrack()
  expect(getUserMedia).toHaveBeenCalledTimes(2)

  next.resolve(cameraStream())
  await current
  expect(second.localParticipant.publishTrack).toHaveBeenCalledOnce()
  expect(sdk.isAddingCamera.value).toBe(false)
})

it('停止時に初期化中のカメラを解放し、初期化後も公開しない', async () => {
  const room = await join()
  const stream = cameraStream()
  const init = Promise.withResolvers<void>()
  getUserMedia.mockResolvedValueOnce(stream)
  setProcessor.mockReturnValueOnce(init.promise)
  const adding = sdk.addCameraTrack(undefined, 'blur')
  await vi.waitFor(() => expect(setProcessor).toHaveBeenCalledOnce())

  const camera = {
    kind: Track.Kind.Video,
    source: Track.Source.Camera,
    track: { sid: 'camera' }
  }
  const screen = {
    kind: Track.Kind.Video,
    source: Track.Source.ScreenShare,
    track: { sid: 'screen' }
  }

  for (const publication of [camera, screen]) {
    sdk.tracksMap.value.set(publication.track.sid, {
      isRemote: false,
      userName: 'me',
      trackPublication: publication as LocalTrackPublication
    })
  }

  expect(sdk.isCameraOn.value).toBe(true)
  expect(sdk.isAddingCamera.value).toBe(true)

  await sdk.stopCameraTracks()
  expect(room.localParticipant.unpublishTrack).toHaveBeenCalledExactlyOnceWith(
    camera.track,
    true
  )
  expect(stream.stop).toHaveBeenCalledOnce()
  expect(sdk.isAddingCamera.value).toBe(false)

  const next = Promise.withResolvers<ReturnType<typeof cameraStream>>()
  getUserMedia.mockReturnValueOnce(next.promise)
  const retry = sdk.addCameraTrack()

  init.resolve()
  await adding
  expect(room.localParticipant.publishTrack).not.toHaveBeenCalled()
  expect(addErrorToast).not.toHaveBeenCalled()
  expect(sdk.isAddingCamera.value).toBe(true)

  next.resolve(cameraStream())
  await retry
  expect(room.localParticipant.publishTrack).toHaveBeenCalledOnce()
})

it('切断後に公開が完了したトラックは元のルームから取り下げる', async () => {
  const room = await join()
  const publication = Promise.withResolvers<void>()
  const participant = room.localParticipant
  participant.publishTrack.mockReturnValueOnce(publication.promise)
  getUserMedia.mockResolvedValueOnce(cameraStream())
  const adding = sdk.addCameraTrack()
  await vi.waitFor(() =>
    expect(participant.publishTrack).toHaveBeenCalledOnce()
  )

  room.listeners.get(RoomEvent.Disconnected)?.()
  expect(sdk.isAddingCamera.value).toBe(false)

  publication.resolve()
  await adding
  expect(participant.unpublishTrack).toHaveBeenCalledWith(
    participant.publishTrack.mock.calls[0]?.[0],
    false
  )
})
