import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({ getVolume: () => 1, setVolume: vi.fn() })
}))

const mountRow = (isRemote: boolean) =>
  shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      trackInfo: {
        isRemote,
        userId: 'user',
        identity: 'user_device'
      } as TrackInfo,
      deviceLabel: '端末1'
    },
    global: { plugins: [createPinia()] }
  })

describe('ParticipantList', () => {
  it('shows this device without a volume that does nothing', () => {
    const row = mountRow(false)
    expect(row.text()).toContain('この端末')
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it('shows the volume of another device', () => {
    const row = mountRow(true)
    expect(row.text()).toContain('端末1')
    expect(row.find('input[type="range"]').exists()).toBe(true)
  })
})
