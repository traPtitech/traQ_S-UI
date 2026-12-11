import { computed, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { Track } from 'livekit-client'

import QallAudio from '/@/components/Main/MainView/QallView/QallAudio.vue'

const qall = vi.hoisted(() => ({
  tracksMap: undefined as unknown,
  screenShareTracks: undefined as unknown
}))
vi.mock('/@/composables/qall/useQall', () => ({ useQall: () => qall }))
vi.mock('/@/components/Main/MainView/QallView/VoiceComponent.vue', () => ({
  default: { name: 'VoiceComponent', props: ['trackInfo'], render: () => null }
}))

const remoteAudio = (source: Track.Source) => ({
  isRemote: true,
  trackPublication: { kind: 'audio', source },
  userName: 'user',
  identity: 'user_device'
})

describe('QallAudio', () => {
  it('does not play a screen share audio before its video is known', () => {
    qall.tracksMap = ref(
      new Map([
        ['TR_mic', remoteAudio(Track.Source.Microphone)],
        ['TR_share', remoteAudio(Track.Source.ScreenShareAudio)]
      ])
    )
    qall.screenShareTracks = computed(() => [])

    const wrapper = mount(QallAudio)

    const voices = wrapper.findAllComponents({ name: 'VoiceComponent' })
    expect(voices.map(v => v.props('trackInfo'))).toEqual([
      remoteAudio(Track.Source.Microphone)
    ])
  })
})
