import { enableAutoUnmount, mount } from '@vue/test-utils'

import CameraDetailSetting from '/@/components/Main/MainView/QallView/CameraDetailSetting.vue'

const { addCameraTrack } = vi.hoisted(() => ({ addCameraTrack: vi.fn() }))

vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => ({ addCameraTrack, isAddingCamera: false })
}))

enableAutoUnmount(afterEach)

const mountSettings = () =>
  mount(CameraDetailSetting, {
    props: { open: true, videoInputs: [] },
    global: {
      mocks: { $boolAttr: (value: boolean) => value || undefined },
      stubs: { ClickOutside: { emits: ['clickOutside'], template: '<slot />' } }
    }
  })

beforeEach(() => {
  addCameraTrack.mockReset()
})

it('ファイル背景を選ぶとファイルを指定するまで追加できない', async () => {
  const wrapper = mountSettings()
  const add = wrapper.get<HTMLButtonElement>('button[data-type="primary"]')

  await wrapper.get('#file').setValue()
  expect(add.element.disabled).toBe(true)
  await add.trigger('click')
  expect(addCameraTrack).not.toHaveBeenCalled()

  await wrapper.get('#blur').setValue()
  expect(add.element.disabled).toBe(false)

  await wrapper.get('#file').setValue()
  const input = wrapper.get('input[type="file"]')
  const file = new File([], 'background.png', { type: 'image/png' })
  Object.defineProperty(input.element, 'files', { value: [file] })
  await input.trigger('change')

  expect(add.element.disabled).toBe(false)
  expect(wrapper.emitted('close')).toBeUndefined()

  addCameraTrack.mockResolvedValueOnce({ trackSid: 'camera' })
  await add.trigger('click')

  expect(addCameraTrack).toHaveBeenCalledWith(undefined, 'file', file)
  expect(wrapper.emitted('close')).toHaveLength(1)
})

it('カメラを公開できなかったときは設定を開いたままにする', async () => {
  const wrapper = mountSettings()
  addCameraTrack.mockResolvedValueOnce(undefined)

  await wrapper.get('button[data-type="primary"]').trigger('click')

  expect(addCameraTrack).toHaveBeenCalledOnce()
  expect(wrapper.emitted('close')).toBeUndefined()
})
