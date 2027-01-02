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

  it('goes on with the track that replaced the previous one of the same SID', async () => {
    const infoOf = (publication: object) =>
      ({ trackPublication: publication }) as unknown as TrackInfo
    const [first, second] = [{ name: 'first' }, { name: 'second' }]
    const publication = { trackSid: 'TR_mic', track: first }
    const wrapper = mount(AudioTrack, {
      props: { trackInfo: infoOf(publication), volume: 1 }
    })
    const { element } = wrapper.find('audio')

    // LiveKitは、前のトラックを外した知らせと新しいトラックの知らせを続けて送る
    publication.track = second
    await wrapper.setProps({ trackInfo: infoOf(publication), volume: 0.5 })

    expect(play.mock.calls).toEqual([
      [first, element, 1],
      [second, element, 0.5]
    ])
    expect(voice.stop).toHaveBeenCalledOnce()
    expect(voice.stop.mock.invocationCallOrder[0]).toBeLessThan(
      play.mock.invocationCallOrder[1] ?? 0
    )

    wrapper.unmount()
    expect(voice.stop).toHaveBeenCalledTimes(2)
  })
})
