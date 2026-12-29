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
  useLiveKitSDK: vi.fn()
}))
const users = vi.hoisted(() => new Map<string, unknown>())
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap: ref(users) })
}))
vi.mock('@shiguredo/virtual-background', () => ({
  VirtualBackgroundProcessor: { isSupported: () => true }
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
      participants: ref([]),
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
        stubs: {
          QallMessageView: { template: '<div><slot /></div>' },
          ClickOutside: { template: '<div><slot /></div>' }
        }
      }
    })

  it('does not reopen the speaker panels after the permission comes back', async () => {
    const wrapper = mountView()
    const canPublish = qall.value['canPublish'] as { value: boolean }
    const openPanels = () => [
      ...['CameraDetailSetting', 'ScreenShareDetailSetting'].filter(name =>
        wrapper.findComponent({ name }).props('open')
      ),
      ...wrapper.findAllComponents({ name: 'SoundBoard' })
    ]
    for (const button of wrapper.findAllComponents({ name: 'DetailButton' })) {
      button.vm.$emit('click')
    }
    wrapper
      .findAllComponents({ name: 'CallControlButtonSmall' })
      .find(b => b.props('icon') === 'sound_detection_loud_sound')
      ?.props('onClick')()
    await nextTick()
    expect(openPanels()).toHaveLength(3)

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
      image,
      expect.any(Function)
    )
  })

  describe('list of the participants', () => {
    const device = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
    const connected = (
      identity: string,
      { isLocal = false, canPublish = false } = {}
    ) => ({ identity, isLocal, canPublish })
    const openList = async () => {
      const wrapper = mountView()
      await wrapper
        .findAllComponents({ name: 'CallControlButtonSmall' })
        .find(b => b.props('icon') === 'account-multiple')
        ?.props('onClick')()
      await nextTick()
      return wrapper.findAllComponents({ name: 'ParticipantList' })
    }
    const setParticipants = (
      ...participants: ReturnType<typeof connected>[]
    ) => {
      qall.value['participants'] = ref(participants)
    }

    beforeEach(() => {
      users.clear()
      for (const id of ['alice', 'bob']) users.set(id, { id })
    })

    it('marks the row of this device even without a microphone', async () => {
      const [pc, phone] = [`alice_${device(1)}`, `alice_${device(2)}`]
      setParticipants(connected(pc, { isLocal: true }), connected(phone))

      const rows = await openList()

      expect(rows.map(row => row.props('isLocal'))).toEqual([true, false])
    })

    it('has everyone connected, also those without a microphone', async () => {
      const [speaker, listener] = [`alice_${device(1)}`, `bob_${device(1)}`]
      const talking = `alice_${device(2)}`
      const trackInfo = {
        identity: talking,
        userId: 'alice',
        trackPublication: { kind: 'audio' }
      }
      setParticipants(
        connected(speaker, { canPublish: true }),
        connected(listener),
        connected(talking, { canPublish: true })
      )
      qall.value['cardTracksMap'] = ref(new Map([['TR', trackInfo]]))

      const rows = await openList()

      expect(
        rows.map(row => [
          row.props('participant').id,
          row.props('device'),
          row.props('trackInfo'),
          row.props('webinar').canPublish
        ])
      ).toEqual([
        ['alice', { number: 1, count: 2 }, undefined, true],
        ['alice', { number: 2, count: 2 }, trackInfo, true],
        ['bob', { number: 1, count: 1 }, undefined, false]
      ])
    })

    it.each([true, false])(
      'lets only those who can speak (%s) manage it',
      async canPublish => {
        qall.value['canPublish'] = ref(canPublish)
        setParticipants(
          connected(`alice_${device(1)}`, { canPublish: true }),
          connected(`bob_${device(1)}`)
        )
        qall.value['pendingSpeakingPermissionUserIds'] = ref(new Set(['bob']))

        const rows = await openList()

        expect(rows.map(row => row.props('webinar'))).toEqual([
          { canPublish: true, canManage: canPublish, pending: false },
          { canPublish: false, canManage: canPublish, pending: true }
        ])
        rows[1]?.vm.$emit('changeSpeakingPermission', true)
        expect(
          qall.value['changeSpeakingPermission']
        ).toHaveBeenCalledExactlyOnceWith('bob', true)
      }
    )

    it('has no permission in a call that is not a webinar', async () => {
      qall.value['isWebinar'] = ref(false)
      setParticipants(connected(`alice_${device(1)}`, { canPublish: true }))

      const rows = await openList()

      expect(rows.map(row => row.props('webinar'))).toEqual([undefined])
    })
  })

  it('shows listeners a note instead of the buttons to speak', async () => {
    const wrapper = mountView()
    const icons = () =>
      ['CallControlButton', 'CallControlButtonSmall'].flatMap(name =>
        wrapper.findAllComponents({ name }).map(b => b.props('icon'))
      )
    const note = '視聴のみです'
    const speaking = ['screen-share', 'video-off', 'microphone-off']
    expect(icons()).toEqual(expect.arrayContaining(speaking))
    expect(wrapper.text()).toContain('ウェビナー')
    expect(wrapper.text()).not.toContain(note)
    const all = icons()

    ;(qall.value['canPublish'] as { value: boolean }).value = false
    await nextTick()

    expect(all.filter(icon => !icons().includes(icon)).toSorted()).toEqual(
      [...speaking, 'sound_detection_loud_sound'].toSorted()
    )
    expect(wrapper.text()).toContain(note)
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
      undefined,
      expect.any(Function)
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
