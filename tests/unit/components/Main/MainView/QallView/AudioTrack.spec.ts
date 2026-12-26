import { flushPromises, mount } from '@vue/test-utils'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useRtcSettings } from '/@/store/app/rtcSettings'

const output = vi.hoisted(() => ({ start: vi.fn(), remove: vi.fn() }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => ({ audioOutput: { value: output } })
}))
vi.mock('/@/store/app/rtcSettings', async () => {
  const { ref } = await import('vue')
  const settings = { masterVolume: ref(0.5) }
  return { useRtcSettings: () => settings }
})

const mediaStreamTrack = { id: 'mic' }
const createSource = vi.fn((_stream: unknown) => ({ connect: () => gain }))
const resume = vi.fn(async () => undefined)
const speaker = { name: 'speaker' }
const connectGain = vi.fn()
const gain = {
  gain: { value: 0, exponentialRampToValueAtTime: vi.fn() },
  connect: connectGain
}

const mountTrack = () => {
  const track = { mediaStreamTrack, attach: vi.fn(), detach: vi.fn() }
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
      'MediaStream',
      class {
        constructor(readonly tracks: unknown[]) {}
      }
    )
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running'
        currentTime = 0
        destination = speaker
        createGain = () => gain
        createMediaStreamSource = createSource
        resume = resume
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
    expect(resume).toHaveBeenCalled()
    // 同じ端末のほかの共有の音が混ざらないよう、このトラックだけを鳴らす
    expect(createSource).toHaveBeenCalledExactlyOnceWith({
      tracks: [mediaStreamTrack]
    })

    wrapper.unmount()
    expect(output.remove).toHaveBeenCalledExactlyOnceWith(context)
  })

  it('follows the volume of the person and the master volume', async () => {
    const { masterVolume } = useRtcSettings()
    onTestFinished(() => {
      masterVolume.value = 0.5
    })
    const { wrapper } = mountTrack()
    expect(gain.gain.value).toBe(1)
    const ramp = gain.gain.exponentialRampToValueAtTime

    await wrapper.setProps({ volume: 0.5 })
    expect(ramp.mock.lastCall?.[0]).toBe(0.5)

    masterVolume.value = 0.25
    await flushPromises()
    expect(ramp.mock.lastCall?.[0]).toBe(0.25)
  })

  it('plays through the element where Web Audio is not available', async () => {
    vi.stubGlobal('AudioContext', undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    onTestFinished(() => warn.mockRestore())
    const { masterVolume } = useRtcSettings()
    masterVolume.value = 0.25
    onTestFinished(() => {
      masterVolume.value = 0.5
    })
    const { wrapper, track } = mountTrack()
    const { element } = wrapper.find('audio')
    expect(track.attach).toHaveBeenCalledExactlyOnceWith(element)
    expect(element.muted).toBe(false)
    expect(element.volume).toBe(0.5)
    expect(output.start).not.toHaveBeenCalled()

    await wrapper.setProps({ volume: 0.5 })
    expect(element.volume).toBe(0.25)
    // 要素の音量は1を超えられない
    masterVolume.value = 1
    await wrapper.setProps({ volume: 2 })
    expect(element.volume).toBe(1)

    wrapper.unmount()
    expect(track.detach).toHaveBeenCalledExactlyOnceWith(element)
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
