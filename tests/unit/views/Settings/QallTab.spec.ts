import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import AToggle from '/@/components/UI/AToggle.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import FormSelector from '/@/components/UI/FormSelector.vue'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import QallTab from '/@/views/Settings/QallTab.vue'

const toast = vi.hoisted(() => ({ addErrorToast: vi.fn() }))
// 許可を求めて断られる
const listDevicesWithMicrophone = vi.hoisted(() =>
  vi.fn(
    async (_signal: AbortSignal): Promise<MediaDeviceInfo[] | undefined> =>
      undefined
  )
)
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))
vi.mock('/@/lib/qall/deviceList', () => ({ listDevicesWithMicrophone }))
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
    restoring: ref(false)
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
      value: Object.assign(new EventTarget(), {
        enumerateDevices: vi.fn(async () => [hiddenMicrophone])
      })
    })
  })

  it('stops listening for voices when it is closed', () => {
    const add = vi.spyOn(speechSynthesis, 'addEventListener')
    const remove = vi.spyOn(speechSynthesis, 'removeEventListener')
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    expect(add).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()

    wrapper.unmount()
    expect(remove.mock.calls).toEqual(add.mock.calls)
  })

  it('offers the Japanese voices whatever way the browser writes the language', () => {
    const voices = ['ja-JP', 'ja_JP', 'ja', 'en-US', 'jav-ID'].map(lang => ({
      name: `voice ${lang}`,
      lang
    }))
    vi.spyOn(speechSynthesis, 'getVoices').mockReturnValue(
      voices as SpeechSynthesisVoice[]
    )
    const { isTtsEnabled, voiceName } = useRtcSettings()
    isTtsEnabled.value = true
    onTestFinished(() => {
      isTtsEnabled.value = false
      voiceName.value = ''
    })
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })

    const selector = wrapper
      .findAllComponents(FormSelector)
      .find(s => s.props('label') === '読み上げボイスの種類')
    expect(
      (selector?.props('options') as { value: string }[]).map(o => o.value)
    ).toEqual(['voice ja-JP', 'voice ja_JP', 'voice ja'])
  })

  it('opens on a browser that cannot read messages aloud', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    Reflect.deleteProperty(globalThis, 'speechSynthesis')
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    await flushPromises()

    expect(wrapper.text()).toContain('読み上げに対応していません')
    expect(wrapper.findComponent(AToggle).exists()).toBe(false)
  })

  it('tells the user that changes are not saved until the settings are restored', async () => {
    vi.useFakeTimers()
    const { restoring } = useRtcSettings()
    onTestFinished(() => {
      vi.useRealTimers()
      restoring.value = false
    })
    restoring.value = true
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    expect(wrapper.text()).not.toContain('保存されない')

    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.text()).toContain('保存されない')

    restoring.value = false
    await flushPromises()
    expect(wrapper.text()).not.toContain('保存されない')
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
    listDevicesWithMicrophone.mockResolvedValueOnce([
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

  it.each([
    ['closed', (wrapper: VueWrapper) => wrapper.unmount()],
    [
      'hidden',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      }
    ]
  ])(
    'stops asking for the microphone when it is %s',
    async (_, leave: (wrapper: VueWrapper) => void) => {
      onTestFinished(() => {
        vi.restoreAllMocks()
      })
      let answer = (): void => undefined
      listDevicesWithMicrophone.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => (answer = resolve))
        return undefined
      })
      const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
      await flushPromises()
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === 'マイクの使用を許可してデバイスを表示')
        ?.vm.$emit('click')
      const signal = listDevicesWithMicrophone.mock.lastCall?.[0]
      expect(signal?.aborted).toBe(false)

      leave(wrapper)
      expect(signal?.aborted).toBe(true)

      answer()
      await flushPromises()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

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

  it('leaves the default microphone chosen, and lets it be chosen again', async () => {
    const { audioInputDeviceId } = useRtcSettings()
    vi.mocked(navigator.mediaDevices.enumerateDevices).mockResolvedValue([
      { kind: 'audioinput', deviceId: 'default', label: '既定 - Built-in' },
      { kind: 'audioinput', deviceId: 'built-in', label: 'Built-in' }
    ] as MediaDeviceInfo[])
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    await flushPromises()

    const select = wrapper
      .findAll('select')
      .find(s => s.text().includes('Built-in'))
    expect(audioInputDeviceId.value).toBe('')
    expect(select?.element.selectedOptions[0]?.text).toBe('既定のマイク')
    expect(select?.findAll('option').map(o => o.text())).toEqual([
      '既定のマイク',
      'Built-in'
    ])
  })

  it('shows the latest devices when an older list arrives later', async () => {
    const answers: ((devices: unknown) => void)[] = []
    vi.mocked(navigator.mediaDevices.enumerateDevices).mockImplementation(
      () => new Promise(resolve => answers.push(resolve as never))
    )
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    const list = (label: string) => [
      { kind: 'audioinput', deviceId: label, label }
    ]

    answers[1]?.(list('USB'))
    answers[0]?.(list('Built-in'))
    await flushPromises()

    expect(wrapper.text()).toContain('USB')
    expect(wrapper.text()).not.toContain('Built-in')
  })

  it('shows the master volume as the loudness it makes', async () => {
    const { masterVolume } = useRtcSettings()
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    expect(wrapper.text()).toContain('100%')

    masterVolume.value = 0.25
    await flushPromises()
    expect(wrapper.text()).toContain('50%')
    masterVolume.value = 0.5
  })

  it('lets the speaker be put back to the default without Web Audio', async () => {
    const setSinkId = vi.fn()
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
      configurable: true,
      value: setSinkId
    })
    const { audioOutputDeviceId } = useRtcSettings()
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLMediaElement.prototype, 'setSinkId')
      audioOutputDeviceId.value = ''
    })
    audioOutputDeviceId.value = 'headset'
    vi.mocked(navigator.mediaDevices.enumerateDevices).mockResolvedValue([
      { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' },
      { kind: 'audiooutput', deviceId: 'headset', label: 'Headset' }
    ] as MediaDeviceInfo[])
    expect(globalThis.AudioContext).toBeUndefined()
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    await flushPromises()

    const select = wrapper
      .findAll('select')
      .find(s => s.text().includes('Headset'))
    expect(select?.element.value).toBe('headset')
    await select?.setValue('')
    expect(audioOutputDeviceId.value).toBe('')
  })

  it('shows the default speaker, and the chosen one even while it is unplugged', async () => {
    const speaker = (deviceId: string, label: string) =>
      ({ kind: 'audiooutput', deviceId, label }) as MediaDeviceInfo
    const microphone = {
      kind: 'audioinput',
      deviceId: 'mic',
      label: 'Microphone'
    } as MediaDeviceInfo
    vi.stubGlobal(
      'AudioContext',
      class {
        setSinkId() {
          return undefined
        }
      }
    )
    const { audioOutputDeviceId } = useRtcSettings()
    const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
    const connect = async (...devices: MediaDeviceInfo[]) => {
      vi.mocked(navigator.mediaDevices.enumerateDevices).mockResolvedValue([
        microphone,
        ...devices
      ])
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
      await flushPromises()
    }
    const speakers = () =>
      wrapper
        .findAll('option')
        .map(option => option.text())
        .filter(text => /スピーカー|ヘッドセット/.test(text))

    await connect(
      speaker('default', '既定 - スピーカー'),
      speaker('h', 'ヘッドセット')
    )
    expect(speakers()).toEqual(['既定のスピーカー', 'ヘッドセット'])

    audioOutputDeviceId.value = 'h'
    await connect()
    expect(speakers()).toEqual([
      '既定のスピーカー',
      '選択中のスピーカー（接続されていません）'
    ])
    audioOutputDeviceId.value = ''
  })
})
