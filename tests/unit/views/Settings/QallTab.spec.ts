import { flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import FormButton from '/@/components/UI/FormButton.vue'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import QallTab from '/@/views/Settings/QallTab.vue'

const toast = vi.hoisted(() => ({ addErrorToast: vi.fn() }))
// 許可を求めて断られる
const ensureDeviceIds = vi.hoisted(() =>
  vi.fn(async (): Promise<MediaDeviceInfo[] | undefined> => undefined)
)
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
    ensureDeviceIds,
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

  it('shows the microphones listed while the microphone was open', async () => {
    // 使っている間しか名前を返さないブラウザと同じく、止めたあとの一覧には名前がない
    ensureDeviceIds.mockResolvedValueOnce([
      { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' }
    ] as MediaDeviceInfo[])
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    await flushPromises()

    const button = wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === 'マイクの使用を許可してデバイスを表示')
    button?.vm.$emit('click')
    await flushPromises()

    expect(toast.addErrorToast).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Microphone')
  })

  it('shows the chosen microphone as unplugged instead of nothing', async () => {
    const { audioInputDeviceId } = useRtcSettings()
    audioInputDeviceId.value = 'headset'
    vi.mocked(navigator.mediaDevices.enumerateDevices).mockResolvedValue([
      { kind: 'audioinput', deviceId: 'built-in', label: 'Built-in' }
    ] as MediaDeviceInfo[])
    try {
      const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
      await flushPromises()

      const select = wrapper
        .findAll('select')
        .find(s => s.text().includes('Built-in'))
      expect(select?.element.value).toBe('headset')
      expect(select?.element.selectedOptions[0]?.text).toContain(
        '接続されていません'
      )
    } finally {
      audioInputDeviceId.value = ''
    }
  })
})
