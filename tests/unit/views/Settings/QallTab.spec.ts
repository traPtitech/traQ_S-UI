import type { ShallowRef } from 'vue'

import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import type { Mock } from 'vitest'

import boolAttr from '/@/bool-attr'
import AToggle from '/@/components/UI/AToggle.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import FormSelector from '/@/components/UI/FormSelector.vue'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import QallTab from '/@/views/Settings/QallTab.vue'

const toast = vi.hoisted(() => ({ addErrorToast: vi.fn() }))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))
vi.mock('/@/composables/qall/useLiveKitSDK', async () => {
  const { shallowRef } = await import('vue')
  const receivedAudio = shallowRef<{ isSpeakerSelectable: boolean }>()
  return { useLiveKitSDK: () => ({ receivedAudio }) }
})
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

const microphones = (...labels: string[]) =>
  labels.map(
    label => ({ kind: 'audioinput', deviceId: label, label }) as MediaDeviceInfo
  )

const getUserMedia = vi.fn<() => Promise<unknown>>()
const enumerateDevices = vi.fn<() => Promise<MediaDeviceInfo[]>>()

/** 呼ばれるたびに待たせ、呼ばれた順に後から答えられるようにする */
const holdAnswers = <T>(asked: Mock<() => Promise<T>>) => {
  const answers: ((value: T) => void)[] = []
  asked.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
  return answers
}

const openMicrophone = () => {
  const stop = vi.fn()
  return { stop, getTracks: () => [{ stop }] }
}

const mountTab = async () => {
  const wrapper = mount(QallTab, { global: { plugins: [boolAttr] } })
  await flushPromises()
  const ask = async () => {
    wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === 'マイクの使用を許可してデバイスを表示')
      ?.vm.$emit('click')
    await flushPromises()
  }
  return { wrapper, ask }
}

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
    // 許可を求めても断られる
    getUserMedia.mockRejectedValue(new DOMException('', 'NotAllowedError'))
    enumerateDevices.mockResolvedValue([hiddenMicrophone])
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        getUserMedia,
        enumerateDevices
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
    const { ask } = await mountTab()

    await ask()

    expect(toast.addErrorToast).toHaveBeenCalledTimes(1)
  })

  it('stays silent when it is closed while listing the devices after a refusal', async () => {
    const { wrapper, ask } = await mountTab()
    const answers = holdAnswers(enumerateDevices)
    await ask()

    wrapper.unmount()
    answers[0]?.([hiddenMicrophone])
    await flushPromises()

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('shows the microphones even if another application is using them', async () => {
    const { wrapper, ask } = await mountTab()
    getUserMedia.mockRejectedValue(new DOMException('', 'NotReadableError'))
    enumerateDevices.mockResolvedValue(microphones('Built-in'))

    await ask()

    expect(wrapper.text()).toContain('Built-in')
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('shows the microphones listed while the microphone was open', async () => {
    const microphone = openMicrophone()
    getUserMedia.mockResolvedValue(microphone)
    // 使っている間しか名前を返さないブラウザと同じにする
    enumerateDevices.mockImplementation(async () =>
      getUserMedia.mock.calls.length > 0 && !microphone.stop.mock.calls.length
        ? microphones('Built-in')
        : [hiddenMicrophone]
    )
    const { wrapper, ask } = await mountTab()

    await ask()

    expect(toast.addErrorToast).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Built-in')
    expect(microphone.stop).toHaveBeenCalled()
  })

  it('shows them even if the devices changed while it was asking', async () => {
    const allow = holdAnswers(getUserMedia)
    const { wrapper, ask } = await mountTab()
    await ask()
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    await flushPromises()

    enumerateDevices.mockResolvedValue(microphones('Built-in'))
    allow[0]?.(openMicrophone())
    await flushPromises()

    expect(wrapper.text()).toContain('Built-in')
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it.each([
    ['first', [0, 1]],
    ['last', [1, 0]]
  ])(
    'shows the devices changed while the microphone was open (its list arrives %s)',
    async (_, order) => {
      const microphone = openMicrophone()
      getUserMedia.mockResolvedValue(microphone)
      const { wrapper, ask } = await mountTab()
      const answers = holdAnswers(enumerateDevices)
      await ask()
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
      const lists = [microphones('Built-in'), microphones('Built-in', 'USB')]

      for (const i of order) {
        // 止めてから届いた一覧では、名前が分からないブラウザがある
        expect(microphone.stop).not.toHaveBeenCalled()
        answers[i]?.(lists[i] ?? [])
        await flushPromises()
      }

      expect(answers).toHaveLength(2)
      expect(microphone.stop).toHaveBeenCalled()
      expect(wrapper.text()).toContain('USB')
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it('lists the devices again before closing the microphone when they could not be listed', async () => {
    const microphone = openMicrophone()
    getUserMedia.mockResolvedValue(microphone)
    const { wrapper, ask } = await mountTab()
    enumerateDevices.mockRejectedValueOnce(new Error())
    enumerateDevices.mockImplementation(async () =>
      microphone.stop.mock.calls.length > 0
        ? [hiddenMicrophone]
        : microphones('Built-in')
    )

    await ask()

    expect(wrapper.text()).toContain('Built-in')
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it.each([
    ['before', [1, 0]],
    ['after', [0, 1]]
  ])(
    'shows the older list when the newer one fails %s it arrives',
    async (_, order) => {
      const [older, newer] = [
        Promise.withResolvers<MediaDeviceInfo[]>(),
        Promise.withResolvers<MediaDeviceInfo[]>()
      ]
      enumerateDevices
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise)
      const { wrapper } = await mountTab()
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
      const finish = [
        () => older.resolve(microphones('Built-in')),
        () => newer.reject(new Error())
      ]

      for (const i of order) {
        finish[i]?.()
        await flushPromises()
      }

      expect(wrapper.text()).toContain('Built-in')
    }
  )

  const setVisibility = (state: DocumentVisibilityState) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    document.dispatchEvent(new Event('visibilitychange'))
  }

  it.each([
    ['closed', (wrapper: VueWrapper) => wrapper.unmount()],
    ['hidden', () => setVisibility('hidden')]
  ])(
    'does not keep the microphone open when it is %s',
    async (_, leave: (wrapper: VueWrapper) => void) => {
      onTestFinished(() => {
        vi.restoreAllMocks()
      })
      const [allow, answers] = [
        holdAnswers(getUserMedia),
        holdAnswers(enumerateDevices)
      ]
      const { wrapper, ask } = await mountTab()
      answers[0]?.([hiddenMicrophone])
      await flushPromises()
      await ask()
      const microphone = openMicrophone()
      allow[0]?.(microphone)
      await flushPromises()
      expect(microphone.stop).not.toHaveBeenCalled()

      leave(wrapper)
      expect(microphone.stop).toHaveBeenCalled()

      answers[1]?.([hiddenMicrophone])
      await flushPromises()
      expect(answers).toHaveLength(2)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['closed', (wrapper: VueWrapper) => wrapper.unmount()],
    ['hidden', () => setVisibility('hidden')]
  ])(
    'stops a microphone allowed after it is %s',
    async (_, leave: (wrapper: VueWrapper) => void) => {
      onTestFinished(() => {
        vi.restoreAllMocks()
      })
      const allow = holdAnswers(getUserMedia)
      const { wrapper, ask } = await mountTab()
      await ask()

      leave(wrapper)
      const microphone = openMicrophone()
      allow[0]?.(microphone)
      await flushPromises()

      expect(microphone.stop).toHaveBeenCalled()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it('lets the user answer after coming back to the page', async () => {
    onTestFinished(() => {
      vi.restoreAllMocks()
    })
    const allow = holdAnswers(getUserMedia)
    const { wrapper, ask } = await mountTab()
    // 前に許可したときは、名前が分からなかった
    getUserMedia.mockResolvedValueOnce(openMicrophone())
    await ask()
    await ask()
    setVisibility('hidden')
    setVisibility('visible')

    enumerateDevices.mockResolvedValue(microphones('Built-in'))
    allow[0]?.(openMicrophone())
    await flushPromises()

    expect(wrapper.text()).toContain('Built-in')
  })

  it.each([
    ['refused', () => Promise.reject(new DOMException('', 'NotAllowedError'))],
    ['allowed', openMicrophone]
  ])(
    'keeps the devices of the last request when the one before is %s later',
    async (_, answer) => {
      const allow = holdAnswers(getUserMedia)
      const { wrapper, ask } = await mountTab()
      await ask()
      await ask()
      enumerateDevices.mockResolvedValue(microphones('Built-in'))
      allow[1]?.(openMicrophone())
      await flushPromises()

      // マイクを止めた後なので、名前が分からない
      enumerateDevices.mockResolvedValue([hiddenMicrophone])
      allow[0]?.(answer())
      await flushPromises()

      expect(wrapper.text()).toContain('Built-in')
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it('shows the chosen microphone as unplugged instead of nothing', async () => {
    const { audioInputDeviceId } = useRtcSettings()
    audioInputDeviceId.value = 'headset'
    enumerateDevices.mockResolvedValue([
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
    enumerateDevices.mockResolvedValue([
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
    enumerateDevices.mockImplementation(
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
    enumerateDevices.mockResolvedValue([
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

  it.each([
    ['only', true, false],
    ['no longer', false, true]
  ])(
    'offers the speakers %s during a call if what plays the voices says so',
    async (_, isSpeakerSelectable, canContextChange) => {
      vi.stubGlobal(
        'AudioContext',
        canContextChange
          ? class {
              setSinkId() {
                return undefined
              }
            }
          : class {}
      )
      enumerateDevices.mockResolvedValue([
        ...microphones('Built-in'),
        { kind: 'audiooutput', deviceId: 'headset', label: 'Headset' }
      ] as MediaDeviceInfo[])
      const { useLiveKitSDK } =
        await import('/@/composables/qall/useLiveKitSDK')
      const receivedAudio = useLiveKitSDK()
        .receivedAudio as unknown as ShallowRef<
        { isSpeakerSelectable: boolean } | undefined
      >
      onTestFinished(() => {
        receivedAudio.value = undefined
      })
      const { wrapper } = await mountTab()
      const isOffered = () => wrapper.text().includes('Headset')
      expect(isOffered()).toBe(canContextChange)

      receivedAudio.value = { isSpeakerSelectable }
      await flushPromises()
      expect(isOffered()).toBe(isSpeakerSelectable)

      receivedAudio.value = undefined
      await flushPromises()
      expect(isOffered()).toBe(canContextChange)
    }
  )

  it.each([
    [
      'the microphone is not allowed',
      () => [hiddenMicrophone],
      [
        'ほかのデバイスは、入力デバイスの欄からマイクの使用を許可すると表示されます。'
      ]
    ],
    [
      'only a speaker without a name is listed',
      () => [{ ...hiddenMicrophone, kind: 'audiooutput' } as MediaDeviceInfo],
      []
    ],
    [
      'the devices cannot be listed',
      () => {
        throw new Error('not listed')
      },
      ['デバイスが取得できませんでした。']
    ]
  ])(
    'lets the speaker be put back to the default even if %s',
    async (_, list, notes) => {
      vi.stubGlobal(
        'AudioContext',
        class {
          setSinkId() {
            return undefined
          }
        }
      )
      const { audioOutputDeviceId } = useRtcSettings()
      onTestFinished(() => {
        audioOutputDeviceId.value = ''
      })
      audioOutputDeviceId.value = 'headset'
      enumerateDevices.mockImplementation(async () => list())
      const { wrapper } = await mountTab()

      const select = wrapper
        .findAll('select')
        .find(s => s.text().includes('既定のスピーカー'))
      expect(select?.element.value).toBe('headset')
      const section = wrapper
        .findAll('section')
        .find(s => s.text().startsWith('出力デバイス'))
      expect(section?.findAll('p').map(p => p.text())).toEqual(notes)
      // 接続されているかは分からない
      expect(select?.findAll('option').map(o => o.text())).toEqual([
        '既定のスピーカー',
        '選択中のスピーカー'
      ])
      await select?.setValue('')
      expect(audioOutputDeviceId.value).toBe('')
    }
  )

  it('lets the noise gate be turned off where it cannot run', async () => {
    expect(globalThis.AudioWorkletNode).toBeUndefined()
    const { noiseGateThreshold } = useRtcSettings()
    onTestFinished(() => {
      noiseGateThreshold.value = -100
    })
    noiseGateThreshold.value = -50
    const { wrapper } = await mountTab()
    const button = () =>
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === 'ノイズゲートを無効にする')

    await button()?.trigger('click')

    expect(noiseGateThreshold.value).toBe(-100)
    expect(button()).toBeUndefined()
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
      enumerateDevices.mockResolvedValue([microphone, ...devices])
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
      await flushPromises()
    }
    const speakers = () =>
      wrapper
        .findAll('option')
        .map(option => option.text())
        .filter(text => /スピーカー|ヘッドセット/.test(text))

    const builtin = speaker('default', '既定 - スピーカー')
    await connect(builtin, speaker('h', 'ヘッドセット'))
    expect(speakers()).toEqual(['既定のスピーカー', 'ヘッドセット'])

    audioOutputDeviceId.value = 'h'
    await connect(builtin)
    expect(speakers()).toEqual([
      '既定のスピーカー',
      '選択中のスピーカー（接続されていません）'
    ])
    audioOutputDeviceId.value = ''
  })
})
