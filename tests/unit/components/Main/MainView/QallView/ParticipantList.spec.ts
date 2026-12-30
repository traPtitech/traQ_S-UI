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
const mountRow = (
  parts: Partial<ParticipantDevice>,
  webinar?: { canManage: boolean; pending?: boolean }
) => {
  const device: ParticipantDevice = {
    identity: 'user_device',
    userId: 'user',
    isLocal: false,
    canPublish: false,
    position: { number: 1, count: 1 },
    microphone,
    ...parts
  }
  const row = shallowMount(ParticipantList, {
    props: {
      participant: { id: 'user', displayName: 'User' } as never,
      device,
      webinar
    },
    global: { plugins: [createPinia()] }
  })
  return { row, device }
}

describe('ParticipantList', () => {
  it.each([
    [false, '発言権限を付与'],
    [true, '発言権限を外す']
  ])(
    'lets a speaker change the permission from %s',
    async (canPublish, action) => {
      const { row } = mountRow({ canPublish }, { canManage: true })
      const button = row.get('button')
      expect(button.text()).toBe(action)
      expect(button.attributes('aria-label')).toBe(`User ${action}`)
      expect(button.attributes('disabled')).toBeUndefined()

      await button.trigger('click')

      expect(row.emitted('changeSpeakingPermission')).toEqual([[!canPublish]])
    }
  )

  it('cannot change the permission while it is being changed', () => {
    const { row } = mountRow({}, { canManage: true, pending: true })
    expect(row.get('button').attributes('disabled')).toBeDefined()
  })

  it.each([
    [1, undefined],
    [2, 'この人のすべての端末に反映されます']
  ])(
    'tells what a change reaches for someone with %s devices',
    (count, title) => {
      const position = { number: 1, count }
      const { row } = mountRow({ position }, { canManage: true })
      expect(row.get('button').attributes('title')).toBe(title)
    }
  )

  it.each([
    ['a webinar', { canManage: false }, true],
    ['another call', undefined, false]
  ])('tells in %s who can speak, without a button', (_, webinar, isShown) => {
    const { row } = mountRow({ canPublish: true }, webinar)
    expect(row.text().includes('発言可')).toBe(isShown)
    expect(row.find('button').exists()).toBe(false)
  })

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
