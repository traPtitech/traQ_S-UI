import { mount } from '@vue/test-utils'

import UserCard from '/@/components/Main/MainView/QallView/UserCard.vue'
import VideoComponent from '/@/components/Main/MainView/QallView/VideoComponent.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => ({
    speakerIdentities: { value: [] },
    cardDeviceLabels: { value: new Map([['user_phone', '端末2']]) }
  })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({
    usersMap: { value: new Map([['user', { name: 'user', iconFileId: '' }]]) }
  })
}))

describe('CardNameLabel', () => {
  it.each([
    ['voice', 'user_phone', 'user端末2', UserCard],
    ['voice', 'user_only', 'user', UserCard],
    ['video', 'user_phone', 'user端末2', VideoComponent],
    ['video', 'user_only', 'user', VideoComponent]
  ])('names the device on a %s card (%s: %s)', (_, identity, label, card) => {
    const trackInfo = {
      isRemote: true,
      trackPublication: { trackSid: 'TR_1' },
      userId: 'user',
      identity
    } as unknown as TrackInfo

    const wrapper = mount(card, {
      props: { trackInfo },
      global: { stubs: { VideoTrack: true } }
    })

    expect(wrapper.text()).toBe(label)
  })
})
