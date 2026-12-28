import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import type { DevicePosition } from '/@/lib/qall/identity'

const setVolume = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({ getVolume: () => 1, setVolume })
}))

const mountRow = (isRemote: boolean, device?: DevicePosition) =>
  shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      trackInfo: {
        isRemote,
        userId: 'user',
        identity: 'user_device'
      } as TrackInfo,
      device
    },
    global: { plugins: [createPinia()] }
  })

describe('ParticipantList', () => {
  it('shows this device without a volume that does nothing', () => {
    const row = mountRow(false, { number: 1, count: 2 })
    expect(row.text()).toBe('Userこの端末')
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it.each([
    ['only that device of several', { number: 2, count: 2 }, '端末2', true],
    ['the person on one device', { number: 1, count: 1 }, '', false]
  ])('changes the volume of %s', async (_, device, label, perDevice) => {
    setVolume.mockClear()
    const row = mountRow(true, device)
    expect(row.text()).toBe(`User${label}`)
    const name = row.get('input[type="range"]').attributes('aria-label')
    expect(name).toBe(
      perDevice ? 'User (端末2) の音量 (通話中のみ)' : 'User の音量'
    )

    await row.get('input[type="range"]').setValue('0.5')

    expect(setVolume).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: 'user', identity: 'user_device' }),
      0.5,
      { perDevice }
    )
  })
})
