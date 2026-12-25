import { ref } from 'vue'

import { mount } from '@vue/test-utils'
import { Track } from 'livekit-client'

import QallAudio from '/@/components/Main/MainView/QallView/QallAudio.vue'

const qall = vi.hoisted(() => ({
  tracksMap: undefined as unknown,
  isScreenShareAudio: (sid: string) => sid === 'TR_share'
}))
vi.mock('/@/composables/qall/useQall', () => ({ useQall: () => qall }))
vi.mock('/@/components/Main/MainView/QallView/VoiceComponent.vue', () => ({
  default: { name: 'VoiceComponent', props: ['trackInfo'], render: () => null }
}))

const audio = (source: Track.Source, isRemote = true) => ({
  isRemote,
  trackPublication: { kind: 'audio', source },
  userId: 'user',
  identity: 'user_device'
})

describe('QallAudio', () => {
  it('plays the others, leaving the sound of a screen share to its card', () => {
    qall.tracksMap = ref(
      new Map([
        ['TR_me', audio(Track.Source.Microphone, false)],
        ['TR_mic', audio(Track.Source.Microphone)],
        ['TR_share', audio(Track.Source.ScreenShareAudio)]
      ])
    )

    const wrapper = mount(QallAudio)

    const voices = wrapper.findAllComponents({ name: 'VoiceComponent' })
    expect(voices.map(v => v.props('trackInfo'))).toEqual([
      audio(Track.Source.Microphone)
    ])
  })
})
