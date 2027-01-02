import { Track } from 'livekit-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraTrack } from '/@/lib/qall/cameraTrack'

const createMediaTrack = () =>
  Object.assign(new EventTarget(), {
    kind: 'video',
    id: 'camera',
    enabled: true,
    muted: false,
    readyState: 'live' as MediaStreamTrackState,
    getSettings: () => ({ width: 640, height: 480, deviceId: 'camera' }),
    getConstraints: () => ({}),
    clone() {
      return this
    },
    stop() {
      this.readyState = 'ended'
    }
  }) as unknown as MediaStreamTrack

let visibility: DocumentVisibilityState = 'visible'
const setVisibility = async (next: DocumentVisibilityState) => {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(10_000)
}

describe('CameraTrack', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'MediaStream',
      class {
        constructor(readonly tracks: MediaStreamTrack[] = []) {}
        getTracks() {
          return this.tracks
        }
        getVideoTracks() {
          return this.tracks
        }
        getAudioTracks() {
          return []
        }
        addTrack(track: MediaStreamTrack) {
          this.tracks.push(track)
        }
        removeTrack() {
          return undefined
        }
      }
    )
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
      () => visibility
    )
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 14) Mobile'
    )
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('is a camera the app provides', () => {
    const track = new CameraTrack(createMediaTrack())
    expect(track.source).toBe(Track.Source.Camera)
    expect(track.isUserProvided).toBe(true)
    track.stop()
  })

  it('turns the camera back on when the app returns to the foreground', async () => {
    const mediaTrack = createMediaTrack()
    const track = new CameraTrack(mediaTrack)
    const element = document.createElement('video')
    track.attach(element)

    await setVisibility('hidden')
    // LiveKitがモバイルで背景のカメラを無効にすることを前提にしている
    expect(mediaTrack.enabled).toBe(false)

    await setVisibility('visible')
    expect(mediaTrack.enabled).toBe(true)
    track.stop()
  })

  it('turns the camera back on even if it was detached in the background', async () => {
    const mediaTrack = createMediaTrack()
    const track = new CameraTrack(mediaTrack)
    const element = document.createElement('video')
    track.attach(element)

    await setVisibility('hidden')
    track.detach(element)
    await setVisibility('visible')
    expect(mediaTrack.enabled).toBe(true)
    track.stop()
  })

  it('keeps a muted camera off', async () => {
    const mediaTrack = createMediaTrack()
    const track = new CameraTrack(mediaTrack)
    await vi.advanceTimersByTimeAsync(0)
    await track.mute()

    await setVisibility('hidden')
    await setVisibility('visible')
    expect(mediaTrack.enabled).toBe(false)
    track.stop()
  })

  it('stops listening once stopped', async () => {
    const mediaTrack = createMediaTrack()
    const track = new CameraTrack(mediaTrack)
    await vi.advanceTimersByTimeAsync(0)
    track.stop()
    mediaTrack.enabled = false
    Object.assign(mediaTrack, { readyState: 'live' })

    await setVisibility('visible')
    expect(mediaTrack.enabled).toBe(false)
  })
})
