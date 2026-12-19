import { flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import NotificationPermissionModal from '/@/components/Modal/NotificationPermissionModal/NotificationPermissionModal.vue'
import {
  declineNotificationPrompt,
  requestNotificationPermission
} from '/@/lib/notification/notification'
import { useModalStore } from '/@/store/ui/modal'

vi.mock('/@/lib/notification/notification', () => ({
  declineNotificationPrompt: vi.fn(),
  requestNotificationPermission: vi.fn()
}))

vi.mock('/@/store/ui/modal', () => {
  const clearModal = vi.fn()
  return { useModalStore: () => ({ clearModal }) }
})

const mountModal = () =>
  mount(NotificationPermissionModal, {
    global: {
      plugins: [boolAttr],
      stubs: {
        ModalFrame: { template: '<div><slot /></div>' }
      }
    }
  })

const clickButton = async (
  wrapper: ReturnType<typeof mountModal>,
  label: string
) => {
  const button = wrapper.findAll('button').find(b => b.text() === label)
  expect(button).toBeDefined()
  await button?.trigger('click')
  await flushPromises()
}

describe('NotificationPermissionModal', () => {
  beforeEach(() => {
    vi.mocked(declineNotificationPrompt).mockClear()
    vi.mocked(requestNotificationPermission).mockReset()
    vi.mocked(useModalStore().clearModal).mockClear()
  })

  it('remembers that the user does not want notifications', async () => {
    const wrapper = mountModal()
    await clickButton(wrapper, '通知しない')

    expect(declineNotificationPrompt).toHaveBeenCalledTimes(1)
    expect(requestNotificationPermission).not.toHaveBeenCalled()
    expect(useModalStore().clearModal).toHaveBeenCalled()
    wrapper.unmount()
    expect(declineNotificationPrompt).toHaveBeenCalledTimes(1)
  })

  it('asks for permission and does not ask again once allowed', async () => {
    vi.mocked(requestNotificationPermission).mockResolvedValue('granted')
    const wrapper = mountModal()
    await clickButton(wrapper, '通知を有効にする')

    expect(requestNotificationPermission).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    expect(declineNotificationPrompt).not.toHaveBeenCalled()
  })

  it('remembers the decision when the system prompt is declined', async () => {
    vi.mocked(requestNotificationPermission).mockResolvedValue('denied')
    const wrapper = mountModal()
    await clickButton(wrapper, '通知を有効にする')

    expect(declineNotificationPrompt).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('treats closing the modal without choosing as not wanting notifications', () => {
    const wrapper = mountModal()
    wrapper.unmount()

    expect(declineNotificationPrompt).toHaveBeenCalledTimes(1)
  })
})
