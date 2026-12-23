import { nextTick, ref } from 'vue'

import { shallowMount } from '@vue/test-utils'
import mitt from 'mitt'
import { createPinia, setActivePinia } from 'pinia'

import QallView from '/@/components/Main/MainView/QallView/QallView.vue'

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
      value: { enumerateDevices: async () => [] }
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

  it('turns on the camera chosen in the settings', async () => {
    const wrapper = mountView()
    const camera = { deviceId: 'back' } as MediaDeviceInfo

    wrapper.findComponent({ name: 'CameraDetailSetting' }).vm.$emit('save', {
      backgroundType: 'original',
      selectedVideoInput: camera
    })
    await nextTick()
    const onClick = wrapper
      .findAllComponents({ name: 'CallControlButton' })
      .find(b => b.props('icon') === 'video-off')
      ?.props('onClick')
    await onClick?.()

    expect(qall.value['addCameraTrack']).toHaveBeenCalledWith(camera)
  })
})
