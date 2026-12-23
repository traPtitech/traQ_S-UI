import { flushPromises, mount } from '@vue/test-utils'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const sdk = vi.hoisted(() => ({ applyAudioOutputDevice: vi.fn() }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => sdk
}))
vi.mock('/@/store/app/rtcSettings', async () => {
  const { ref } = await import('vue')
  const settings = { masterVolume: ref(0.5), audioOutputDeviceId: ref('') }
  return { useRtcSettings: () => settings }
})

const speaker = { name: 'speaker' }
const connectGain = vi.fn()
const gain = {
  gain: { value: 0, exponentialRampToValueAtTime: vi.fn() },
  connect: connectGain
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

  it('plays nothing before the output device is decided', async () => {
    let decide = (): void => undefined
    sdk.applyAudioOutputDevice.mockReturnValue(
      new Promise<void>(resolve => {
        decide = resolve
      })
    )
    const wrapper = mount(AudioTrack, {
      props: {
        trackInfo: {
          isRemote: true,
          trackPublication: {
            trackSid: 'TR_mic',
            track: { mediaStream: {}, attach: vi.fn(), detach: vi.fn() }
          },
          userId: 'user',
          identity: 'user_device'
        } as unknown as TrackInfo,
        volume: 1
      }
    })
    await flushPromises()

    expect(wrapper.find('audio').element.muted).toBe(true)
    expect(connectGain).not.toHaveBeenCalled()

    decide()
    await flushPromises()
    expect(connectGain).toHaveBeenCalledExactlyOnceWith(speaker)
    wrapper.unmount()
  })
})
