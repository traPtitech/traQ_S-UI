import type { Room } from 'livekit-client'

import { CallSession } from '/@/composables/qall/callSession'
import type { Camera } from '/@/composables/qall/camera'
import type { Microphone } from '/@/composables/qall/microphone'
import { AudioOutput } from '/@/lib/qall/audioOutput'
import type { ReceivedAudio } from '/@/lib/qall/receivedAudio'
import type AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'

const createRoom = () => {
  const disconnect = vi.fn(async () => undefined)
  return { room: { disconnect } as unknown as Room, disconnect }
}

const closeReceivedAudio = vi.fn()
const createSession = (room: Room) =>
  new CallSession(
    'channel',
    room,
    new AudioOutput(
      () => '',
      () => undefined
    ),
    { close: closeReceivedAudio } as unknown as ReceivedAudio,
    { deviceId: '', noiseSuppression: 'browser', noiseGateThreshold: -100 }
  )

/** 出力先の決まった効果音を持たせる */
const addMixer = async (
  session: CallSession,
  playFileSource: () => Promise<void>
) => {
  const context = { close: vi.fn(async () => undefined) }
  session.mixerContext = context as unknown as AudioContext
  session.mixer = { playFileSource } as unknown as AudioStreamMixer
  await new Promise<void>(resolve =>
    session.audioOutput.start(context as unknown as AudioContext, resolve)
  )
  return context
}

const createTrack = () => ({ stop: vi.fn() })

const createCamera = () => createTrack() as unknown as Camera
const createMicrophone = (track?: object) =>
  ({ track, isMuted: false, stop: vi.fn() }) as unknown as Microphone

describe('CallSession', () => {
  beforeEach(() => {
    closeReceivedAudio.mockClear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases every resource it holds when closed', async () => {
    const { room, disconnect } = createRoom()
    const session = createSession(room)

    const microphone = createMicrophone()
    session.adoptMicrophone(microphone)
    const playFileSource = vi.fn(async () => undefined)
    const mixerContext = await addMixer(session, playFileSource)
    const camera = createCamera()
    const cameraTrack = createTrack()
    session.cameras.set(cameraTrack as never, camera)
    const shareVideo = createTrack()
    const shareAudio = createTrack()
    session.screenShares.set(shareVideo as never, shareAudio as never)
    const pending = vi.fn()
    session.hold(pending)

    await session.close()

    expect(session.isClosed).toBe(true)
    expect(pending).toHaveBeenCalledOnce()
    expect(microphone.stop).toHaveBeenCalledOnce()
    expect(session.microphone).toBeUndefined()
    expect(camera.stop).toHaveBeenCalledOnce()
    expect(session.cameras.size).toBe(0)
    expect(session.screenShares.size).toBe(0)
    expect(cameraTrack.stop).toHaveBeenCalled()
    expect(shareVideo.stop).toHaveBeenCalled()
    expect(shareAudio.stop).toHaveBeenCalled()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(playFileSource).toHaveBeenCalledWith('qall_end')
    expect(mixerContext.close).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(mixerContext.close).toHaveBeenCalledOnce()
  })

  it('stops the media before it waits for the disconnection', async () => {
    let finishDisconnect: () => void = () => undefined
    const disconnect = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finishDisconnect = resolve
        })
    )
    const session = createSession({ disconnect } as unknown as Room)
    const pending = vi.fn()
    session.hold(pending)
    const microphone = createMicrophone()
    session.adoptMicrophone(microphone)
    const camera = createCamera()
    const cameraTrack = createTrack()
    session.cameras.set(cameraTrack as never, camera)

    const closing = session.close()
    expect(pending).toHaveBeenCalledOnce()
    expect(closeReceivedAudio).toHaveBeenCalledOnce()
    expect(session.isClosed).toBe(true)
    expect(microphone.stop).toHaveBeenCalledOnce()
    expect(cameraTrack.stop).toHaveBeenCalled()
    expect(camera.stop).toHaveBeenCalledOnce()
    finishDisconnect()
    await closing
  })

  it('closes the audio context even if the end sound never finishes', async () => {
    const session = createSession(createRoom().room)
    const playFileSource = vi.fn(() => new Promise<void>(() => undefined))
    const mixerContext = await addMixer(session, playFileSource)

    const closing = session.close()
    expect(playFileSource).toHaveBeenCalledOnce()
    await vi.runAllTimersAsync()
    await closing

    expect(mixerContext.close).toHaveBeenCalledOnce()
  })

  it('does not play the end sound when silent', async () => {
    const session = createSession(createRoom().room)
    const playFileSource = vi.fn(async () => undefined)
    await addMixer(session, playFileSource)
    await session.close({ silent: true })
    expect(playFileSource).not.toHaveBeenCalled()
  })

  it('closes only once', async () => {
    const { room, disconnect } = createRoom()
    const session = createSession(room)
    await Promise.all([session.close(), session.close()])
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('releases media held after it was closed right away', async () => {
    const session = createSession(createRoom().room)
    await session.close()
    const cleanup = vi.fn()
    session.hold(cleanup)
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('does not release media whose hold was released', async () => {
    const session = createSession(createRoom().room)
    const cleanup = vi.fn()
    const release = session.hold(cleanup)
    release()
    await session.close()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('cancels video starts on stop and on close', async () => {
    const session = createSession(createRoom().room)
    const stopCamera = vi.fn()
    const stopScreenShare = vi.fn()
    const camera = session.start('camera', stopCamera)
    const screenShare = session.start('screenShare', stopScreenShare)
    expect(camera.isCancelled()).toBe(false)

    session.cancelStarts('camera')
    expect(camera.isCancelled()).toBe(true)
    // 取得途中の資源は、取り消した時点で止める
    expect(stopCamera).toHaveBeenCalledOnce()
    expect(screenShare.isCancelled()).toBe(false)
    expect(stopScreenShare).not.toHaveBeenCalled()
    expect(session.start('camera', vi.fn()).isCancelled()).toBe(false)

    await session.close()
    expect(screenShare.isCancelled()).toBe(true)
    expect(stopScreenShare).toHaveBeenCalledOnce()
    expect(stopCamera).toHaveBeenCalledOnce()
  })

  it('does not stop the media of a start that has finished', async () => {
    const session = createSession(createRoom().room)
    const stopPending = vi.fn()
    session.start('camera', stopPending).finish()

    session.cancelStarts('camera')
    await session.close()
    expect(stopPending).not.toHaveBeenCalled()
  })

  it('runs video operations one by one even after a failure', async () => {
    const session = createSession(createRoom().room)
    const order: string[] = []
    const first = session.runVideoOperation(async () => {
      order.push('first')
      throw new Error('failed')
    })
    const second = session.runVideoOperation(async () => {
      order.push('second')
      return 2
    })
    await expect(first).rejects.toThrow('failed')
    await expect(second).resolves.toBe(2)
    expect(order).toEqual(['first', 'second'])
  })

  it('reports each device problem once per call', () => {
    const session = createSession(createRoom().room)
    expect(session.markNotified('missingMicrophone')).toBe(true)
    expect(session.markNotified('missingMicrophone')).toBe(false)
    expect(session.markNotified('suppressorFailed')).toBe(true)
    expect(
      createSession(createRoom().room).markNotified('missingMicrophone')
    ).toBe(true)
  })

  it('forgets the resources tied to a stopped track', () => {
    const { room } = createRoom()
    const session = createSession(room)
    const camera = createCamera()
    const video = {} as never
    const micTrack = {} as never
    const microphone = createMicrophone(micTrack)
    session.cameras.set(video, camera)
    session.screenShares.set(video, {} as never)
    session.adoptMicrophone(microphone)

    session.forgetTrack(video)
    expect(session.cameras.size).toBe(0)
    expect(camera.stop).toHaveBeenCalledOnce()
    expect(session.screenShares.size).toBe(0)
    expect(session.microphone).toBe(microphone)
    expect(session.isMicOn).toBe(true)

    session.forgetTrack(micTrack)
    expect(session.microphone).toBeUndefined()
    expect(session.isMicOn).toBe(false)
    expect(microphone.stop).toHaveBeenCalledOnce()
  })

  it('keeps the video of a screen share whose audio has stopped', () => {
    const session = createSession(createRoom().room)
    const [video, audio] = [createTrack(), createTrack()]
    session.screenShares.set(video as never, audio as never)

    session.forgetTrack(audio as never)

    expect([...session.screenShares]).toEqual([[video, undefined]])
    expect(video.stop).not.toHaveBeenCalled()
  })

  it('stops the video it owns but no longer publishes', () => {
    const { room } = createRoom()
    const session = createSession(room)
    const camera = createCamera()
    const cameraTrack = createTrack()
    session.cameras.set(cameraTrack as never, camera)
    const screen = createTrack()
    const screenAudio = createTrack()
    session.screenShares.set(screen as never, screenAudio as never)

    session.stopUnpublishedVideo('camera')
    expect(cameraTrack.stop).toHaveBeenCalledOnce()
    expect(camera.stop).toHaveBeenCalledOnce()
    expect(session.cameras.size).toBe(0)
    expect(screen.stop).not.toHaveBeenCalled()

    session.stopUnpublishedVideo('screenShare')
    expect(screen.stop).toHaveBeenCalledOnce()
    expect(screenAudio.stop).toHaveBeenCalledOnce()
    expect(session.screenShares.size).toBe(0)
  })
})
