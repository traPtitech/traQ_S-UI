import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const setVolume = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({ getVolume: () => 1, setVolume })
}))

const trackInfo = { userId: 'user', identity: 'user_device' } as TrackInfo

const mountRow = (props: {
  isLocal?: boolean
  trackInfo?: TrackInfo
  deviceLabel?: string
}) =>
  shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      ...props
    },
    global: { plugins: [createPinia()] }
  })

describe('ParticipantList', () => {
  it.each([
    ['with a microphone', trackInfo],
    ['without a microphone', undefined]
  ])('shows this device %s and no volume that does nothing', (_, trackInfo) => {
    const row = mountRow({ isLocal: true, trackInfo, deviceLabel: '端末1' })
    expect(row.text()).toContain('この端末')
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it.each([
    ['only that device of several', '端末1', true],
    ['the person on one device', undefined, false]
  ])('changes the volume of %s', async (_, deviceLabel, perDevice) => {
    setVolume.mockClear()
    const row = mountRow({ trackInfo, deviceLabel })
    expect(row.text()).toBe(`User${deviceLabel ?? ''}`)

    await row.get('input[type="range"]').setValue('0.5')

    expect(setVolume).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: 'user', identity: 'user_device' }),
      0.5,
      { perDevice }
    )
  })
})
