import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import AudioTrack from '/@/components/Main/MainView/QallView/AudioTrack.vue'
import ScreenShareComponent from '/@/components/Main/MainView/QallView/ScreenShareComponent.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { clearParticipantVolumes } from '/@/composables/qall/useQallVolume'

vi.mock('/@/composables/qall/useLiveKitSDK', () => ({}))

const track = (trackSid: string, isRemote: boolean) =>
  ({ isRemote, trackPublication: { trackSid } }) as unknown as TrackInfo

const mountShare = (props: { isRemote?: boolean; notMute?: boolean } = {}) => {
  const { isRemote = true, notMute = true } = props
  return shallowMount(ScreenShareComponent, {
    props: {
      trackInfo: track('TR_v', isRemote),
      audioTrackInfo: track('TR_a', isRemote),
      notMute
    },
    global: { plugins: [createPinia()] }
  })
}

describe('ScreenShareComponent', () => {
  beforeEach(() => {
    clearParticipantVolumes()
  })

  it('keeps the volume after the share is shown again', async () => {
    const first = mountShare()
    await first.find('input').setValue('0.5')
    expect(first.findComponent(AudioTrack).props('volume')).toBe(0.5)
    first.unmount()

    expect(mountShare().findComponent(AudioTrack).props('volume')).toBe(0.5)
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
