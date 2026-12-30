import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import ParticipantList from '/@/components/Main/MainView/QallView/ParticipantList.vue'
import type { ParticipantDevice } from '/@/composables/qall/useQall'

const setVolume = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQallVolume', () => ({
  useQallVolume: () => ({
    getVolume: () => 1,
    isVolumeSaved: ({ position }: ParticipantDevice) => position.count === 1,
    setVolume
  })
}))

const microphone = {} as ParticipantDevice['microphone']
const mountRow = (parts: Partial<ParticipantDevice>) => {
  const device: ParticipantDevice = {
    identity: 'user_device',
    userId: 'user',
    isLocal: false,
    position: { number: 1, count: 1 },
    microphone,
    ...parts
  }
  const row = shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      device
    },
    global: { plugins: [createPinia()] }
  })
  return { row, device }
}

describe('ParticipantList', () => {
  it.each([
    ['this device', { isLocal: true }, 'この端末'],
    ['a device without a microphone', { microphone: undefined }, '端末1']
  ])('shows %s without a volume that does nothing', (_, parts, label) => {
    const { row } = mountRow({ position: { number: 1, count: 2 }, ...parts })
    expect(row.text()).toBe(`User${label}`)
    expect(row.find('input[type="range"]').exists()).toBe(false)
  })

  it.each([
    [
      'only that device of several',
      { number: 2, count: 2 },
      '端末2',
      'User (端末2) の音量 (通話中のみ)'
    ],
    ['the person on one device', { number: 1, count: 1 }, '', 'User の音量']
  ])('changes the volume of %s', async (_, position, label, name) => {
    setVolume.mockClear()
    const { row, device } = mountRow({ position })
    expect(row.text()).toBe(`User${label}`)
    const slider = row.get('input[type="range"]')
    expect(slider.attributes('aria-label')).toBe(name)

    await slider.setValue('0.5')

    expect(setVolume).toHaveBeenCalledExactlyOnceWith(device, 0.5)
  })
})
