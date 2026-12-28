import { mount } from '@vue/test-utils'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const voice = { setVolume: vi.fn(), stop: vi.fn() }
const play = vi.fn((..._args: unknown[]) => voice)
const call = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => ({ receivedAudio: call })
}))

describe('AudioTrack', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    call.value = { play }
  })

  it('plays the track in the call from its appearance until it is gone', async () => {
    const track = {}
    const publication: { trackSid: string; track?: object } = {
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
    const { element } = wrapper.find('audio')
    expect(play).toHaveBeenCalledExactlyOnceWith(track, element, 1)

    await wrapper.setProps({ volume: 0.5 })
    expect(voice.setVolume).toHaveBeenCalledExactlyOnceWith(0.5)

    // 外れるころには、通話もトラックも残っていない
    call.value = undefined
    publication.track = undefined
    wrapper.unmount()
    expect(voice.stop).toHaveBeenCalledOnce()
  })
})
