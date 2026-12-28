import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import FormButton from '/@/components/UI/FormButton.vue'

const addCameraTrack = vi.hoisted(() => vi.fn())
const addErrorToast = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQall', async () => {
  const { ref } = await import('vue')
  const backgroundFile = ref<File>()
  return {
    useQall: () => ({
      addCameraTrack,
      backgroundFile,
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
      value: { enumerateDevices: async () => cameras }
    })
  })

  it('uses the first camera once the cameras are listed', async () => {
    const { wrapper, settings } = await setup()

    expect(
      wrapper.find<HTMLSelectElement>('#camera-select').element.value
    ).toBe('front')
    await settings.startCamera()
    expect(addCameraTrack).toHaveBeenCalledWith('front', 'original', undefined)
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
    expect(addCameraTrack).toHaveBeenCalledWith('back', 'blur', undefined)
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
    expect(addCameraTrack).toHaveBeenLastCalledWith(
      'back',
      'original',
      undefined
    )

    await select.setValue('front')
    expect(wrapper.text()).not.toContain('未接続')
    await settings.startCamera()
    expect(addCameraTrack).toHaveBeenLastCalledWith(
      'front',
      'original',
      undefined
    )
  })

  it('moves to the next camera when the first one could not be used', async () => {
    const { settings } = await setup()
    // 外れたことが一覧にまだ出ていない
    navigator.mediaDevices.enumerateDevices = async () => cameras.slice(1)
    addCameraTrack.mockResolvedValueOnce(false)
    await settings.startCamera()
    expect(addCameraTrack).toHaveBeenLastCalledWith(
      'front',
      'original',
      undefined
    )

    await settings.startCamera()
    expect(addCameraTrack).toHaveBeenLastCalledWith(
      'back',
      'original',
      undefined
    )
  })

  it('lists the cameras by name once the camera is allowed', async () => {
    let isAllowed = false
    navigator.mediaDevices.enumerateDevices = async () =>
      isAllowed
        ? cameras
        : [{ kind: 'videoinput', deviceId: '', label: '' } as MediaDeviceInfo]
    const { wrapper, settings } = await setup()
    expect(wrapper.text()).toContain('No Label')

    addCameraTrack.mockImplementationOnce(async () => (isAllowed = true))
    await settings.startCamera()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('No Label')
    expect(wrapper.text()).toContain('back')
  })

  it('does not show the real background when no image is chosen yet', async () => {
    const { wrapper, settings } = await setup()
    await wrapper.find('#file').setValue()

    await settings.startCamera()

    expect(addCameraTrack).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('背景画像を選択してください')
  })
})
