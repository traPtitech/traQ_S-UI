import { nextTick, ref } from 'vue'

import { flushPromises, shallowMount } from '@vue/test-utils'
import mitt from 'mitt'
import { type Pinia, createPinia, setActivePinia } from 'pinia'

import QallView from '/@/components/Main/MainView/QallView/QallView.vue'
import { useCameraSettings } from '/@/composables/qall/useCameraSettings'
import { useStampPicker } from '/@/store/ui/stampPicker'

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

describe('QallView', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        enumerateDevices: async () => [],
        getDisplayMedia: async () => undefined
      })
    })
    qall.value = {
      cardTracksMap: ref(new Map()),
      callingChannel: ref('channel'),
      leaveQall: vi.fn(),
      addScreenShareTrack: vi.fn(),
      addCameraTrack: vi.fn(),
      backgroundFile: ref<File>(),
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
      isMicStarting: ref(false),
      isCameraStarting: ref(false),
      isScreenShareStarting: ref(false),
      participantIdentities: ref([]),
      localIdentity: ref(''),
      isSubView: ref(false)
    }
    // 設定は画面を作り直しても残る
    const { selectedCameraId, backgroundType } = useCameraSettings()
    selectedCameraId.value = ''
    backgroundType.value = 'original'
  })

  const mountView = () =>
    shallowMount(QallView, {
      global: {
        plugins: [pinia],
        stubs: { QallMessageView: { template: '<div><slot /></div>' } }
      }
    })

  it('does not reopen the speaker panels after the permission comes back', async () => {
    const wrapper = mountView()
    const canPublish = qall.value['canPublish'] as { value: boolean }
    const openPanels = () =>
      ['CameraDetailSetting', 'ScreenShareDetailSetting'].filter(name =>
        wrapper.findComponent({ name }).props('open')
      )
    for (const button of wrapper.findAllComponents({ name: 'DetailButton' })) {
      button.vm.$emit('click')
    }
    await nextTick()
    expect(openPanels()).toHaveLength(2)

    canPublish.value = false
    await nextTick()
    expect(openPanels()).toEqual([])
    canPublish.value = true
    await nextTick()
    expect(openPanels()).toEqual([])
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
    const { backgroundType, backgroundFile } = useCameraSettings()
    const image = new File([], 'background.png')
    backgroundType.value = 'file'
    backgroundFile.value = image

    await buttonOf(wrapper, 'video-off')?.props('onClick')()

    expect(qall.value['addCameraTrack']).toHaveBeenCalledWith(
      'back',
      'file',
      image
    )
  })

  it('marks the row of this device even without a microphone', async () => {
    qall.value['localIdentity'] = ref('user_pc')
    qall.value['rooms'] = ref([
      {
        channel: { id: 'channel' },
        participants: ['user_pc', 'user_phone'].map(identity => ({
          user: { id: 'user' },
          identity,
          canPublish: false
        }))
      }
    ])
    const wrapper = shallowMount(QallView, {
      global: {
        plugins: [createPinia()],
        stubs: {
          QallMessageView: { template: '<div><slot /></div>' },
          ClickOutside: { template: '<div><slot /></div>' }
        }
      }
    })
    await wrapper
      .findAllComponents({ name: 'CallControlButtonSmall' })
      .find(b => b.props('icon') === 'account-multiple')
      ?.props('onClick')()
    await nextTick()

    expect(
      wrapper
        .findAllComponents({ name: 'ParticipantList' })
        .map(row => row.props('isLocal'))
    ).toEqual([true, false])
  })

  it('keeps the chosen camera and background after the permission comes back', async () => {
    const cameras = ['front', 'back'].map(deviceId => ({
      kind: 'videoinput',
      deviceId,
      label: deviceId
    }))
    navigator.mediaDevices.enumerateDevices = async () =>
      cameras as MediaDeviceInfo[]
    const wrapper = shallowMount(QallView, {
      global: {
        plugins: [createPinia()],
        mocks: { $boolAttr: () => undefined },
        stubs: {
          QallMessageView: { template: '<div><slot /></div>' },
          ClickOutside: { template: '<div><slot /></div>' },
          CameraDetailSetting: false
        }
      }
    })
    await flushPromises()
    const settings = () =>
      wrapper.findComponent({ name: 'CameraDetailSetting' })
    const open = async () => {
      wrapper
        .findAllComponents({ name: 'DetailButton' })
        .at(-1)
        ?.vm.$emit('click')
      await nextTick()
    }
    await open()
    await settings().find('#blur').setValue()
    await settings().find('#camera-select').setValue('back')

    const canPublish = qall.value['canPublish'] as { value: boolean }
    canPublish.value = false
    await nextTick()
    canPublish.value = true
    await nextTick()
    await open()

    expect(
      settings().find<HTMLSelectElement>('#camera-select').element.value
    ).toBe('back')
    await buttonOf(wrapper, 'video-off')?.props('onClick')()
    expect(qall.value['addCameraTrack']).toHaveBeenCalledWith(
      'back',
      'blur',
      undefined
    )
  })

  it('opens where the browser gives no devices', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined
    })
    const warn = vi.spyOn(console, 'warn').mockReturnValue()
    const wrapper = mountView()
    await flushPromises()

    expect(buttonOf(wrapper, 'video-off')).toBeDefined()
    expect(warn).toHaveBeenCalledWith(
      '[Qall] failed to list the cameras',
      expect.any(TypeError)
    )
    warn.mockRestore()
  })

  it('offers to share the screen only where the browser can', () => {
    expect(buttonOf(mountView(), 'screen-share')).toBeDefined()

    Reflect.deleteProperty(navigator.mediaDevices, 'getDisplayMedia')
    expect(buttonOf(mountView(), 'screen-share')).toBeUndefined()
  })

  it('closes its reaction picker when it is left', async () => {
    const { isStampPickerShown } = useStampPicker()
    const wrapper = mountView()
    wrapper
      .findAllComponents({ name: 'CallControlButtonSmall' })
      .find(b => b.props('icon') === 'add_reaction')
      ?.props('onClick')()
    expect(isStampPickerShown.value).toBe(true)

    wrapper.unmount()
    expect(isStampPickerShown.value).toBe(false)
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
