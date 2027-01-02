import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import ScreenShareComponent from '/@/components/Main/MainView/QallView/ScreenShareComponent.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

vi.mock('/@/composables/qall/useLiveKitSDK', async () => {
  const { reactive, shallowRef } = await import('vue')
  const session = shallowRef({ shareVolumes: reactive(new Map()) })
  return { useLiveKitSDK: () => ({ session }) }
})

vi.mock('/@/composables/qall/useQall', () => ({ useQall: () => ({}) }))

const track = (trackSid: string, isRemote: boolean) =>
  ({
    isRemote,
    identity: 'user_device',
    trackPublication: { trackSid }
  }) as unknown as TrackInfo

const mountShare = (
  props: { isRemote?: boolean; notMute?: boolean; sid?: string } = {}
) => {
  const { isRemote = true, notMute = true, sid = '1' } = props
  return shallowMount(ScreenShareComponent, {
    props: {
      trackInfo: track(`TR_v${sid}`, isRemote),
      audioTrackInfo: track(`TR_a${sid}`, isRemote),
      notMute
    },
    global: { plugins: [createPinia()] }
  })
}

describe('ScreenShareComponent', () => {
  it('keeps the volume after the share is shown or published again', async () => {
    const first = mountShare()
    await first.find('input').setValue('0.5')
    expect(first.findComponent(AudioTrack).props('volume')).toBe(0.5)
    first.unmount()

    const shownVolume = (sid: string) =>
      mountShare({ sid }).findComponent(AudioTrack).props('volume')
    expect(shownVolume('1')).toBe(0.5)
    expect(shownVolume('2')).toBe(0.5)
  })

  it.each([
    ['of my own', { isRemote: false }],
    ['in the list', { notMute: false }]
  ])('shows no volume for a share %s, which makes no sound', (_, props) => {
    const wrapper = mountShare(props)
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.findComponent(AudioTrack).exists()).toBe(false)
  })
})
