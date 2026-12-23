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
  getAudioContextForDevice: vi.fn(),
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
      rooms: ref([]),
      canPublish: ref(true),
      isWebinar: ref(true),
      changeSpeakingPermission: vi.fn(),
      pendingSpeakingPermissionUserIds: ref(new Set()),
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
  it('does not reopen the speaker panels after the permission comes back', async () => {
    const wrapper = mountView()
    const canPublish = qall.value['canPublish'] as { value: boolean }
    for (const button of wrapper.findAllComponents({ name: 'DetailButton' })) {
      button.vm.$emit('click')
    }
    await nextTick()
    expect(
      wrapper.findComponent({ name: 'CameraDetailSetting' }).props('open')
    ).toBe(true)
    expect(
      wrapper.findComponent({ name: 'ScreenShareDetailSetting' }).props('open')
    ).toBe(true)

    canPublish.value = false
    await nextTick()
    canPublish.value = true
    await nextTick()

    expect(
      wrapper.findComponent({ name: 'CameraDetailSetting' }).props('open')
    ).toBe(false)
    expect(
      wrapper.findComponent({ name: 'ScreenShareDetailSetting' }).props('open')
    ).toBe(false)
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
