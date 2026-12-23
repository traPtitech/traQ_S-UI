import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import CameraDetailSetting from '/@/components/Main/MainView/QallView/CameraDetailSetting.vue'
import FormButton from '/@/components/UI/FormButton.vue'

const addCameraTrack = vi.hoisted(() => vi.fn())
vi.mock('/@/composables/qall/useQall', async () => {
  const { ref } = await import('vue')
  return {
    useQall: () => ({ addCameraTrack, isCameraStarting: ref(false) })
  }
})

const cameras = ['front', 'back'].map(
  deviceId =>
    ({ kind: 'videoinput', deviceId, label: deviceId }) as MediaDeviceInfo
)

// 一覧は開いた後から届く
const mountWithLateCameras = async () => {
  const wrapper = mount(CameraDetailSetting, {
    props: { open: true, videoInputs: [] },
    global: { plugins: [createPinia()], mocks: { $boolAttr: () => undefined } }
  })
  await wrapper.setProps({ videoInputs: cameras })
  const add = () => wrapper.findComponent(FormButton).vm.$emit('click')
  return { wrapper, add }
}

describe('CameraDetailSetting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses the first camera once the cameras are listed', async () => {
    const { wrapper, add } = await mountWithLateCameras()

    add()
    expect(addCameraTrack).toHaveBeenCalledWith(
      cameras[0],
      'original',
      undefined
    )
    expect(wrapper.emitted('save')).toBeUndefined()
  })

  it('uses the camera that was chosen', async () => {
    const { wrapper, add } = await mountWithLateCameras()

    await wrapper.find('#camera-select').setValue('back')
    add()
    expect(addCameraTrack).toHaveBeenCalledWith(
      cameras[1],
      'original',
      undefined
    )
    expect(wrapper.emitted('save')?.[0]).toEqual([
      expect.objectContaining({ selectedVideoInput: cameras[1] })
    ])
  })
})
