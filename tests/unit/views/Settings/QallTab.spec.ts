import { flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import FormButton from '/@/components/UI/FormButton.vue'
import QallTab from '/@/views/Settings/QallTab.vue'

const toast = vi.hoisted(() => ({ addErrorToast: vi.fn() }))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))
vi.mock('/@/store/app/rtcSettings', async () => {
  const { ref } = await import('vue')
  const settings = {
    masterVolume: ref(0.5),
    audioInputDeviceId: ref(''),
    audioOutputDeviceId: ref(''),
    noiseSuppression: ref('browser'),
    noiseGateThreshold: ref(-100),
    isTtsEnabled: ref(false),
    voiceName: ref(''),
    voicePitch: ref(1),
    voiceRate: ref(1.2),
    voiceVolume: ref(1),
    isMute: ref(false),
    // 許可を求めて断られる
    ensureDeviceIds: async () => false,
    selectAvailableAudioInput: () => false
  }
  return { useRtcSettings: () => settings }
})

const hiddenMicrophone = {
  kind: 'audioinput',
  deviceId: '',
  label: ''
} as MediaDeviceInfo

describe('QallTab', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [],
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [hiddenMicrophone])
      }
    })
  })

  it('tells the user when the microphone is still not allowed', async () => {
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    await flushPromises()

    const button = wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === 'マイクの使用を許可してデバイスを表示')
    button?.vm.$emit('click')
    await flushPromises()

    expect(button).toBeDefined()
    expect(toast.addErrorToast).toHaveBeenCalledTimes(1)
  })
})
