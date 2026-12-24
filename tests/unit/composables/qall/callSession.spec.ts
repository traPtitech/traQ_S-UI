import type { Room } from 'livekit-client'

import {
  CallSession,
  type CameraProcessor
} from '/@/composables/qall/callSession'
import { AudioOutput } from '/@/lib/qall/audioOutput'
import type AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import type ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'

const createRoom = () => {
  const disconnect = vi.fn(async () => undefined)
  return { room: { disconnect } as unknown as Room, disconnect }
}

const createSession = (room: Room) =>
  new CallSession(
    room,
    new AudioOutput(
      () => '',
      () => undefined
    )
  )

const createTrack = () => ({ stop: vi.fn() })

const createCameraProcessor = () => {
  const track = createTrack()
  const backgroundTrack = createTrack()
  const processor = {
    processor: { stopProcessing: vi.fn() },
    track,
    backgroundImageSrc: { getTracks: () => [backgroundTrack] },
    disposeBackground: vi.fn()
  }
  return {
    cameraProcessor: processor as unknown as CameraProcessor,
    processor,
    backgroundTrack
  }
}

describe('CallSession', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases every resource it holds when closed', async () => {
    const { room, disconnect } = createRoom()
    const session = createSession(room)

    const micTrack = createTrack()
    session.micStream = {
      getTracks: () => [micTrack]
    } as unknown as MediaStream
    const micContext = { close: vi.fn(async () => undefined) }
    session.micContext = micContext as unknown as AudioContext
    const mixerContext = { close: vi.fn(async () => undefined) }
    session.mixerContext = mixerContext as unknown as ExtendedAudioContext
    const mixer = { playFileSource: vi.fn(async () => undefined) }
    session.mixer = mixer as unknown as AudioStreamMixer
    const camera = createCameraProcessor()
    const cameraTrack = createTrack()
    session.cameraProcessors.set(cameraTrack as never, camera.cameraProcessor)
    const shareVideo = createTrack()
    const shareAudio = createTrack()
    session.screenShares.set(shareVideo as never, shareAudio as never)
    const pending = vi.fn()
    session.hold(pending)

    await session.close()

    expect(session.isClosed).toBe(true)
    expect(pending).toHaveBeenCalledOnce()
    expect(micTrack.stop).toHaveBeenCalledOnce()
    expect(session.micStream).toBeUndefined()
    expect(camera.processor.processor.stopProcessing).toHaveBeenCalledOnce()
    expect(camera.processor.track.stop).toHaveBeenCalledOnce()
    expect(camera.backgroundTrack.stop).toHaveBeenCalledOnce()
    expect(camera.processor.disposeBackground).toHaveBeenCalledOnce()
    expect(session.cameraProcessors.size).toBe(0)
    expect(session.screenShares.size).toBe(0)
    expect(cameraTrack.stop).toHaveBeenCalled()
    expect(shareVideo.stop).toHaveBeenCalled()
    expect(shareAudio.stop).toHaveBeenCalled()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(mixer.playFileSource).toHaveBeenCalledWith('qall_end')
    expect(micContext.close).toHaveBeenCalledOnce()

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
    const micTrack = createTrack()
    session.micStream = {
      getTracks: () => [micTrack]
    } as unknown as MediaStream
    const camera = createCameraProcessor()
    const cameraTrack = createTrack()
    session.cameraProcessors.set(cameraTrack as never, camera.cameraProcessor)

    const closing = session.close()
    expect(pending).toHaveBeenCalledOnce()
    expect(session.isClosed).toBe(true)
    expect(micTrack.stop).toHaveBeenCalledOnce()
    expect(cameraTrack.stop).toHaveBeenCalled()
    expect(camera.processor.track.stop).toHaveBeenCalledOnce()
    finishDisconnect()
    await closing
  })

  it('closes the audio contexts even if the end sound never finishes', async () => {
    const session = createSession(createRoom().room)
    session.mixer = {
      playFileSource: vi.fn(() => new Promise<void>(() => undefined))
    } as unknown as AudioStreamMixer
    const micContext = { close: vi.fn(async () => undefined) }
    session.micContext = micContext as unknown as AudioContext
    const mixerContext = { close: vi.fn(async () => undefined) }
    session.mixerContext = mixerContext as unknown as ExtendedAudioContext

    const closing = session.close()
    await vi.runAllTimersAsync()
    await closing

    expect(micContext.close).toHaveBeenCalledOnce()
    expect(mixerContext.close).toHaveBeenCalledOnce()
  })

  it('does not play the end sound when silent', async () => {
    const session = createSession(createRoom().room)
    const mixer = { playFileSource: vi.fn(async () => undefined) }
    session.mixer = mixer as unknown as AudioStreamMixer
    await session.close({ silent: true })
    expect(mixer.playFileSource).not.toHaveBeenCalled()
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
    const camera = createCameraProcessor()
    const video = {} as never
    const rawMicrophone = createTrack()
    const mic = { isMuted: false, on: () => mic } as never
    session.cameraProcessors.set(video, camera.cameraProcessor)
    session.screenShares.set(video, {} as never)
    session.adoptMicrophone({
      context: {} as never,
      stream: { getTracks: () => [rawMicrophone] } as never,
      track: mic,
      source: { disconnect: () => undefined } as never,
      input: {} as never,
      browserSuppression: false
    })

    session.forgetTrack(video)
    expect(session.cameraProcessors.size).toBe(0)
    expect(camera.processor.track.stop).toHaveBeenCalledOnce()
    expect(session.screenShares.size).toBe(0)
    expect(session.micTrack).toBe(mic)
    expect(session.isMicOn).toBe(true)

    session.forgetTrack(mic)
    expect(session.micTrack).toBeUndefined()
    expect(session.isMicOn).toBe(false)
    expect(rawMicrophone.stop).toHaveBeenCalledOnce()
  })

  it('stops the video it owns but no longer publishes', () => {
    const { room } = createRoom()
    const session = createSession(room)
    const camera = createCameraProcessor()
    const cameraTrack = createTrack()
    session.cameraProcessors.set(cameraTrack as never, camera.cameraProcessor)
    const screen = createTrack()
    const screenAudio = createTrack()
    session.screenShares.set(screen as never, screenAudio as never)

    session.stopUnpublishedVideo('camera')
    expect(cameraTrack.stop).toHaveBeenCalledOnce()
    expect(camera.processor.processor.stopProcessing).toHaveBeenCalledOnce()
    expect(session.cameraProcessors.size).toBe(0)
    expect(screen.stop).not.toHaveBeenCalled()

    session.stopUnpublishedVideo('screenShare')
    expect(screen.stop).toHaveBeenCalledOnce()
    expect(screenAudio.stop).toHaveBeenCalledOnce()
    expect(session.screenShares.size).toBe(0)
  })
})
