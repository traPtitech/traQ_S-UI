import type { Ref } from 'vue'

import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import FormButton from '/@/components/UI/FormButton.vue'

const addCameraTrack = vi.hoisted(() => vi.fn())
/** 次に始めるカメラを開く */
const openCameraOnce = (deviceId: string) =>
  addCameraTrack.mockImplementationOnce(
    async (_id, _type, _file, onOpened: (deviceId: string) => void) =>
      onOpened(deviceId)
  )
/** 最後に始めたカメラと背景 */
const lastStarted = () => addCameraTrack.mock.lastCall?.slice(0, 2)
const addErrorToast = vi.hoisted(() => vi.fn())
const canProcess = vi.hoisted(() => vi.fn(() => true))
vi.mock('@shiguredo/virtual-background', () => ({
  VirtualBackgroundProcessor: { isSupported: canProcess }
}))
vi.mock('/@/composables/qall/useQall', async () => {
  const { ref } = await import('vue')
  const backgroundFile = ref<File>()
  const isCameraOn = ref(false)
  return {
    useQall: () => ({
      addCameraTrack,
      backgroundFile,
      isCameraOn,
      isCameraStarting: ref(false)
    })
  }
})
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast })
}))

const cameras = ['front', 'back'].map(
  deviceId =>
    ({ kind: 'videoinput', deviceId, label: deviceId }) as MediaDeviceInfo
)

// 設定は画面を開き直しても残るので、テストごとに読み込み直す
const setup = async () => {
  vi.resetModules()
  const { default: CameraDetailSetting } =
    await import('/@/components/Main/MainView/QallView/CameraDetailSetting.vue')
  const { useCameraSettings } =
    await import('/@/composables/qall/useCameraSettings')
  const mountSetting = () =>
    mount(CameraDetailSetting, {
      props: { open: true },
      global: {
        plugins: [createPinia()],
        mocks: { $boolAttr: () => undefined }
      }
    })
  const wrapper = mountSetting()
  // 一覧は開いた後から届く
  await useCameraSettings().updateVideoInputs()
  await wrapper.vm.$nextTick()
  const add = () =>
    wrapper.findComponent({ name: FormButton.name }).vm.$emit('click')
  return { wrapper, mountSetting, add, settings: useCameraSettings() }
}

describe('CameraDetailSetting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => cameras,
        getDisplayMedia: async () => undefined
      }
    })
  })

  it('uses the first camera once the cameras are listed', async () => {
    const { wrapper, settings } = await setup()

    expect(
      wrapper.find<HTMLSelectElement>('#camera-select').element.value
    ).toBe('front')
    await settings.startCamera()
    expect(lastStarted()).toEqual(['front', 'original'])
  })

  it('keeps the chosen camera and background when it is opened again', async () => {
    const { wrapper, mountSetting, settings } = await setup()
    await wrapper.find('#camera-select').setValue('back')
    await wrapper.find('#blur').setValue()
    wrapper.unmount()

    const reopened = mountSetting()

    expect(
      reopened.find<HTMLSelectElement>('#camera-select').element.value
    ).toBe('back')
    expect(reopened.find<HTMLInputElement>('#blur').element.checked).toBe(true)
    await settings.startCamera()
    expect(lastStarted()).toEqual(['back', 'blur'])
  })

  it('does not replace the chosen camera while it is unplugged', async () => {
    const { wrapper, settings } = await setup()
    const select = wrapper.find<HTMLSelectElement>('#camera-select')
    await select.setValue('back')

    navigator.mediaDevices.enumerateDevices = async () => cameras.slice(0, 1)
    await settings.updateVideoInputs()
    await wrapper.vm.$nextTick()
    expect(select.element.value).toBe('back')
    expect(select.element.selectedOptions[0]?.text).toContain('未接続')
    await settings.startCamera()
    expect(lastStarted()).toEqual(['back', 'original'])

    await select.setValue('front')
    expect(wrapper.text()).not.toContain('未接続')
    await settings.startCamera()
    expect(lastStarted()).toEqual(['front', 'original'])
  })

  it.each([
    ['tells', 'front'],
    ['does not tell', '']
  ])(
    'does not replace the camera it has opened when it is unplugged (the browser %s its ID)',
    async (_, openedId) => {
      const { wrapper, settings } = await setup()
      openCameraOnce(openedId)
      navigator.mediaDevices.enumerateDevices = async () => cameras.slice(1)
      await settings.startCamera()
      await wrapper.vm.$nextTick()

      const select = wrapper.find<HTMLSelectElement>('#camera-select').element
      expect(select.selectedOptions[0]?.text).toContain('未接続')
      await settings.startCamera()
      expect(lastStarted()).toEqual(['front', 'original'])
    }
  )

  it('moves to the next camera when the first one could not be used', async () => {
    const { settings } = await setup()
    // 外れたことが一覧にまだ出ていない
    navigator.mediaDevices.enumerateDevices = async () => cameras.slice(1)
    addCameraTrack.mockResolvedValueOnce(false)
    await settings.startCamera()
    expect(lastStarted()).toEqual(['front', 'original'])

    await settings.startCamera()
    expect(lastStarted()).toEqual(['back', 'original'])
  })

  it('lists the cameras by name once the camera is allowed', async () => {
    let isAllowed = false
    navigator.mediaDevices.enumerateDevices = async () =>
      isAllowed
        ? cameras
        : [{ kind: 'videoinput', deviceId: '', label: '' } as MediaDeviceInfo]
    const { wrapper, settings } = await setup()
    expect(wrapper.text()).toContain('No Label')

    // 許可の画面で、先頭でないカメラを選んだ
    openCameraOnce('back')
    isAllowed = true
    await settings.startCamera()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('No Label')
    expect(
      wrapper.find<HTMLSelectElement>('#camera-select').element.value
    ).toBe('back')
    await settings.startCamera()
    expect(lastStarted()).toEqual(['back', 'original'])
  })

  it('does not call the chosen camera unplugged while the IDs are hidden', async () => {
    const { wrapper, settings } = await setup()
    await wrapper.find('#camera-select').setValue('back')

    navigator.mediaDevices.enumerateDevices = async () =>
      [{ kind: 'videoinput', deviceId: '', label: '' }] as MediaDeviceInfo[]
    await settings.updateVideoInputs()
    await wrapper.vm.$nextTick()

    const [shown] =
      wrapper.find<HTMLSelectElement>('#camera-select').element.selectedOptions
    expect(shown?.text).toBe('選択中のカメラ')
  })

  it.each([
    ['listed', cameras],
    ['hidden', [{ kind: 'videoinput', deviceId: '', label: '' }]]
  ])(
    'keeps a camera chosen while another one is being started (the cameras are %s)',
    async (_, listed) => {
      navigator.mediaDevices.enumerateDevices = async () =>
        listed as MediaDeviceInfo[]
      const { settings } = await setup()
      addCameraTrack.mockImplementationOnce(
        async (_id, _type, _file, onOpened: (deviceId: string) => void) => {
          settings.selectedCameraId.value = 'back'
          onOpened('front')
        }
      )

      await settings.startCamera()

      expect(settings.selectedCameraId.value).toBe('back')
    }
  )

  it('shows the older list when the newer one could not be taken', async () => {
    const { wrapper, settings } = await setup()
    vi.spyOn(console, 'warn').mockReturnValueOnce()
    let answer: (devices: MediaDeviceInfo[]) => void = () => undefined
    navigator.mediaDevices.enumerateDevices = () =>
      new Promise(resolve => (answer = resolve))
    const older = settings.updateVideoInputs()
    navigator.mediaDevices.enumerateDevices = () => Promise.reject(new Error())
    await settings.updateVideoInputs()

    answer([{ ...cameras[0], label: 'new' } as MediaDeviceInfo])
    await older
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('new')
  })

  it('shows the latest cameras when an older list arrives later', async () => {
    const { wrapper, settings } = await setup()
    const answers: ((devices: MediaDeviceInfo[]) => void)[] = []
    navigator.mediaDevices.enumerateDevices = () =>
      new Promise(resolve => answers.push(resolve))
    const updates = [settings.updateVideoInputs(), settings.updateVideoInputs()]

    answers[1]?.(cameras)
    answers[0]?.(cameras.slice(0, 1))
    await Promise.all(updates)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('back')
  })

  it('offers only the backgrounds this device can show', async () => {
    const offered = async () => {
      const { wrapper } = await setup()
      return wrapper.findAll('input[type="radio"]').map(r => r.element.id)
    }
    expect(await offered()).toEqual(['original', 'blur', 'file', 'screen'])

    Reflect.deleteProperty(navigator.mediaDevices, 'getDisplayMedia')
    expect(await offered()).toEqual(['original', 'blur', 'file'])

    canProcess.mockReturnValue(false)
    onTestFinished(() => void canProcess.mockReturnValue(true))
    expect(await offered()).toEqual(['original'])
  })

  it('tells that a change is not applied to the camera that is on', async () => {
    const { wrapper } = await setup()
    expect(wrapper.text()).not.toContain('今のカメラには反映されません')

    const { useQall } = await import('/@/composables/qall/useQall')
    const { isCameraOn } = useQall() as unknown as { isCameraOn: Ref<boolean> }
    isCameraOn.value = true
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('今のカメラには反映されません')
  })

  it('does not show the real background when no image is chosen yet', async () => {
    const { wrapper, settings } = await setup()
    await wrapper.find('#file').setValue()

    await settings.startCamera()

    expect(addCameraTrack).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('背景画像を選択してください')
  })
})
