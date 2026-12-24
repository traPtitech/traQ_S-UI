import { flushPromises, mount } from '@vue/test-utils'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const output = vi.hoisted(() => ({ start: vi.fn(), remove: vi.fn() }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => ({ audioOutput: { value: output } })
}))
vi.mock('/@/store/app/rtcSettings', async () => {
  const { ref } = await import('vue')
  const settings = { masterVolume: ref(0.5) }
  return { useRtcSettings: () => settings }
})

const speaker = { name: 'speaker' }
const connectGain = vi.fn()
const gain = {
  gain: { value: 0, exponentialRampToValueAtTime: vi.fn() },
  connect: connectGain
}

const mountTrack = () => {
  const track = { mediaStream: {}, attach: vi.fn(), detach: vi.fn() }
  const publication: { trackSid: string; track?: typeof track } = {
    trackSid: 'TR_mic',
    track
  }
  const wrapper = mount(AudioTrack, {
    props: {
      trackInfo: {
        isRemote: true,
        trackPublication: publication,
        userId: 'user',
        identity: 'user_device'
      } as unknown as TrackInfo,
      volume: 1
    }
  })
  return { wrapper, track, publication }
}

describe('AudioTrack', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running'
        currentTime = 0
        destination = speaker
        createGain = () => gain
        createMediaStreamSource = () => ({ connect: () => gain })
        close = async () => undefined
      }
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('plays only when the output of the call starts it', async () => {
    const { wrapper } = mountTrack()
    await flushPromises()

    expect(wrapper.find('audio').element.muted).toBe(true)
    expect(connectGain).not.toHaveBeenCalled()

    const [context, play] = output.start.mock.calls[0] ?? []
    play()
    expect(connectGain).toHaveBeenCalledExactlyOnceWith(speaker)

    wrapper.unmount()
    expect(output.remove).toHaveBeenCalledExactlyOnceWith(context)
  })

  it('detaches the element it attached even after the track is gone from the publication', () => {
    const { wrapper, track, publication } = mountTrack()
    const { element } = wrapper.find('audio')
    expect(track.attach).toHaveBeenCalledExactlyOnceWith(element)

    publication.track = undefined
    wrapper.unmount()

    expect(track.detach).toHaveBeenCalledExactlyOnceWith(element)
  })
})
