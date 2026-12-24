import { nextTick, ref } from 'vue'

import { flushPromises, shallowMount } from '@vue/test-utils'
import mitt from 'mitt'
import { createPinia, setActivePinia } from 'pinia'

import QallView from '/@/components/Main/MainView/QallView/QallView.vue'
import { useCameraSettings } from '/@/composables/qall/useCameraSettings'

// 子の部品が読み込む音声まわりは、読み込めればよい
vi.hoisted(() => {
  globalThis.AudioContext ??= class {} as unknown as typeof AudioContext
})
const qall = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => qall.value
}))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: vi.fn()
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap: ref(new Map()) })
}))
vi.mock('/@/store/ui/stampPicker', () => ({
  useStampPickerInvoker: () => ({ openStampPicker: vi.fn() })
}))

describe('QallView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        enumerateDevices: async () => []
      })
    })
    qall.value = {
      tracksMap: ref(new Map()),
      screenShareTracks: ref([]),
      callingChannel: ref('channel'),
      leaveQall: vi.fn(),
      addScreenShareTrack: vi.fn(),
      addCameraTrack: vi.fn(),
      stopCamera: vi.fn(),
      stopScreenShare: vi.fn(),
      publishData: vi.fn(),
      toggleMicMute: vi.fn(),
      qallMitt: mitt(),
      isMicOn: ref(false),
      isCameraOn: ref(false),
      isScreenSharing: ref(false),
      isMicStarting: ref(false),
      isCameraStarting: ref(false),
      isScreenShareStarting: ref(false),
      participantIdentities: ref([]),
      isSubView: ref(false)
    }
  })

  const mountView = () =>
    shallowMount(QallView, {
      global: {
        plugins: [createPinia()],
        stubs: { QallMessageView: { template: '<div><slot /></div>' } }
      }
    })

  const buttonOf = (wrapper: ReturnType<typeof mountView>, icon: string) =>
    wrapper
      .findAllComponents({ name: 'CallControlButton' })
      .find(b => b.props('icon') === icon)

  it('starts the camera with the chosen camera and background', async () => {
    const cameras = [{ kind: 'videoinput', deviceId: 'back' }]
    navigator.mediaDevices.enumerateDevices = async () =>
      cameras as MediaDeviceInfo[]
    const wrapper = mountView()
    await flushPromises()
    const { backgroundType, backgroundImage } = useCameraSettings()
    const image = new File([], 'background.png')
    backgroundType.value = 'file'
    backgroundImage.value = image

    await buttonOf(wrapper, 'video-off')?.props('onClick')()

    expect(qall.value['addCameraTrack']).toHaveBeenCalledWith(
      cameras[0],
      'file',
      image
    )
  })

  it.each([
    ['isCameraStarting', 'video', 'stopCamera'],
    ['isScreenShareStarting', 'stop-screen-share', 'stopScreenShare'],
    ['isMicStarting', 'microphone', 'toggleMicMute']
  ])('can be cancelled from the button while %s', async (state, icon, stop) => {
    const wrapper = mountView()
    ;(qall.value[state] as { value: boolean }).value = true
    await nextTick()

    const button = buttonOf(wrapper, icon)
    expect(button?.props('isStarting')).toBe(true)
    await button?.props('onClick')()

    expect(qall.value[stop]).toHaveBeenCalledOnce()
    expect(qall.value['addCameraTrack']).not.toHaveBeenCalled()
    expect(qall.value['addScreenShareTrack']).not.toHaveBeenCalled()
  })
})
