import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const setVolume = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({ getVolume: () => 1, setVolume })
}))

const mountRow = (isRemote: boolean, deviceLabel?: string) =>
  shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      trackInfo: {
        isRemote,
        userId: 'user',
        identity: 'user_device'
      } as TrackInfo,
      deviceLabel
    },
    global: { plugins: [createPinia()] }
  })

describe('ParticipantList', () => {
  it('shows this device without a volume that does nothing', () => {
    const row = mountRow(false, '端末1')
    expect(row.text()).toContain('この端末')
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it.each([
    ['only that device of several', '端末1', true],
    ['the person on one device', undefined, false]
  ])('changes the volume of %s', async (_, deviceLabel, perDevice) => {
    setVolume.mockClear()
    const row = mountRow(true, deviceLabel)
    expect(row.text()).toBe(`User${deviceLabel ?? ''}`)

    await row.get('input[type="range"]').setValue('0.5')

    expect(setVolume).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: 'user', identity: 'user_device' }),
      0.5,
      { perDevice }
    )
  })
})
