import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({ getVolume: () => 1, setVolume: vi.fn() })
}))

const trackInfo = { userId: 'user', identity: 'user_device' } as TrackInfo

const mountRow = (props: { isLocal?: boolean; trackInfo?: TrackInfo }) =>
  shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      deviceLabel: '端末1',
      ...props
    },
    global: { plugins: [createPinia()] }
  })

describe('ParticipantList', () => {
  it.each([
    ['with a microphone', trackInfo],
    ['without a microphone', undefined]
  ])('shows this device %s and no volume that does nothing', (_, trackInfo) => {
    const row = mountRow({ isLocal: true, trackInfo })
    expect(row.text()).toContain('この端末')
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it('shows the volume of another device', () => {
    const row = mountRow({ trackInfo })
    expect(row.text()).toContain('端末1')
    expect(row.find('input[type="range"]').exists()).toBe(true)
  })
})
