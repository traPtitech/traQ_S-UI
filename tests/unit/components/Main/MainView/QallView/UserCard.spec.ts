import { mount } from '@vue/test-utils'

import UserCard from '/@/components/Main/MainView/QallView/UserCard.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => ({
    speakerIdentities: { value: [{ identity: 'user_pc', name: 'user' }] },
    cardDeviceLabels: { value: new Map() }
  })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({
    usersMap: { value: new Map([['user', { name: 'user', iconFileId: '' }]]) }
  })
}))

describe('UserCard', () => {
  it.each([
    ['user_pc', 'true'],
    ['user_phone', 'false']
  ])(
    'shows the speaking mark only on the device that speaks (%s)',
    (identity, isSpeaking) => {
      const wrapper = mount(UserCard, {
        props: {
          trackInfo: {
            isRemote: true,
            trackPublication: { trackSid: 'TR_mic' },
            userId: 'user',
            identity
          } as unknown as TrackInfo
        }
      })

      expect(wrapper.find('[data-is-speaking]').attributes()).toMatchObject({
        'data-is-speaking': isSpeaking
      })
    }
  )
})
