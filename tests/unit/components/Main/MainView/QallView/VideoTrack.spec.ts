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
})
