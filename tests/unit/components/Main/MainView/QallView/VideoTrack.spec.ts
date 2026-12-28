import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'

import VideoTrack from '/@/components/Main/MainView/QallView/VideoTrack.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

describe('VideoTrack', () => {
  it('leaves no element attached to the track after it is unmounted', () => {
    const attachedElements = new Set<unknown>()
    const trackInfo = {
      isRemote: true,
      trackPublication: {
        trackSid: 'TR_video',
        track: {
          attach: (element: unknown) => attachedElements.add(element),
          detach: (element: unknown) => attachedElements.delete(element)
        }
      },
      userId: 'user',
      identity: 'user_device'
    } as unknown as TrackInfo

    // 拡大と解除を繰り返すと、そのたびに要素が作り直される
    for (let i = 0; i < 3; i++) {
      const wrapper = mount(VideoTrack, { props: { trackInfo } })
      expect([...attachedElements]).toEqual([wrapper.find('video').element])
      wrapper.unmount()
    }

    expect(attachedElements.size).toBe(0)
  })

  it('shows the track that replaced the previous one of the same SID', async () => {
    const attached: string[] = []
    const trackOf = (name: string) => ({
      attach: () => attached.push(name),
      detach: () => attached.splice(attached.indexOf(name), 1)
    })
    const infoOf = (publication: object) =>
      ({ trackPublication: publication }) as unknown as TrackInfo
    const publication = { trackSid: 'TR_video', track: trackOf('first') }
    const wrapper = mount(VideoTrack, {
      props: { trackInfo: infoOf(publication) }
    })
    expect(attached).toEqual(['first'])

    publication.track = trackOf('second')
    await wrapper.setProps({ trackInfo: infoOf(publication) })
    expect(attached).toEqual(['second'])

    wrapper.unmount()
    expect(attached).toEqual([])
  })

  it('goes on playing after coming back from another screen', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined)
    const trackInfo = {
      trackPublication: { track: { attach: vi.fn(), detach: vi.fn() } }
    } as unknown as TrackInfo
    const isShown = ref(true)
    mount(
      defineComponent(
        () => () =>
          h(KeepAlive, () =>
            isShown.value ? h(VideoTrack, { trackInfo }) : null
          )
      )
    )
    isShown.value = false
    await nextTick()
    play.mockClear()

    // 画面から外れている間に、ブラウザが映像を止めている
    isShown.value = true
    await nextTick()
    expect(play).toHaveBeenCalled()
  })
})
