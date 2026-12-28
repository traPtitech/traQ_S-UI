import type * as LiveKit from 'livekit-client'
import { RoomEvent, Track } from 'livekit-client'

import type * as QallAudio from '/@/lib/qall/audio'

/*
 * 通話のテストの共通部分。
 * 静的な import より先にモックを登録するため、specでは vi.hoisted の中で読み込む。
 * specで vi.mock を足すときは、その読み込みより前に書く。ここでモックしたものは、specでは替えられない
 */

const fake = await vi.hoisted(() => import('./callFakes'))

export type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}
export const defer = <T = void>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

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

export const { createLocalScreenTracks } = await import('livekit-client')
export const { applySinkId } = await import('/@/lib/qall/audio')
const { useRtcSettings } = await import('/@/store/app/rtcSettings')
export const rtcSettings = useRtcSettings()
export const { addInfoToast } = toast
const { useLiveKitSDK } = await import('/@/composables/qall/useLiveKitSDK')
export const sdk = useLiveKitSDK()

export const getUserMedia = vi.fn()
export const getDisplayMedia = vi.fn()

export const microphone = () => {
  const track = new fake.FakeTrack('audio')
  return { getTracks: () => [track], getAudioTracks: () => [track] }
}

export const at = <T>(items: T[], index: number) => {
  const item = items.at(index)
  if (!item) throw new Error(`item ${index} is not created`)
  return item
}
export const room = (index: number) => at(fake.FakeRoom.instances, index)
/** 効果音のcontextは退出音のあとに閉じるので、分けて見る */
export const microphoneContexts = () =>
  fake.FakeAudioContext.instances.filter(
    c =>
      c.gains.length === 0 &&
      !fake.FakeMixer.instances.some(m => m.context === c)
  )

/** 背景などに使うブラウザの機能。借りたものと返したものを数える */
export const stubBrowserApis = () => {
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

export const settle = () => new Promise(r => setTimeout(r, 0))
/** 次の画面共有で選ばれる映像と音声 */
export const shareTracks = () => {
  const tracks = [
    new fake.FakeTrack('video', Track.Source.ScreenShare),
    new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
  ] as const
  vi.mocked(createLocalScreenTracks).mockResolvedValue(tracks as never)
  return tracks
}
export const publishedTracks = () =>
  Array.from(
    room(0).localParticipant.trackPublications.values(),
    p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
  )
/** やり直しても公開できないようにする */
export const failToPublish = () => {
  const { publishTrack } = room(0).localParticipant
  publishTrack
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce(new Error('timeout'))
}
/** 参加して、後から用意するマイクと効果音も待つ */
export const join = async (name: string) => {
  await sdk.joinRoom(name)
  await settle()
}
/** 参加し終えている通話のチャンネル */
export const joinedChannel = () =>
  sdk.session.value?.joined.value ? sdk.session.value.channelId : undefined
/** 長く出す知らせ */
export const notices = () => toast.addToast.mock.calls.map(([t]) => t.text)
export const setCanPublish = (index: number, canPublish: boolean) => {
  const target = room(index)
  const previous = target.localParticipant.permissions
  target.localParticipant.permissions = { canPublish }
  target.emit(
    RoomEvent.ParticipantPermissionsChanged,
    previous,
    target.localParticipant
  )
}
/** 参加し終える前に発言権限が付く */
export const joinGranted = async () => {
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

/** マイク・カメラ・画面を取る機能と、音を扱う機能 */
export const stubMediaApis = () => {
  vi.stubGlobal('AudioContext', fake.FakeAudioContext)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      getUserMedia,
      getDisplayMedia,
      enumerateDevices: async () => []
    })
  })
}

/** テストごとに初期化し、終わったら退出する。describe の中で呼ぶ */
export const setUpCallTests = () => {
  beforeAll(stubMediaApis)

  beforeEach(() => {
    fake.reset()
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
}

// vi.hoisted の値は、宣言と同時には書き出せない
export { fake, toast, worklet, requestOptions }
