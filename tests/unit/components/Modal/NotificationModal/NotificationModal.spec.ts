import { ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'

import NotificationModal from '/@/components/Modal/NotificationModal/NotificationModal.vue'

const primaryView = ref({ type: 'thread', channelId: 'id' })
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ primaryView })
}))
vi.mock('/@/store/ui/modal', () => ({
  useModalStore: () => ({ currentState: ref() })
}))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({ channelIdToPathString: () => '#path' })
}))

it.each(['thread', 'channel', 'inactive', 'removed'])(
  'restores focus only to an active opener (%s)',
  async mode => {
    primaryView.value = {
      type: mode === 'channel' ? 'channel' : 'thread',
      channelId: 'id'
    }
    const opener = document.createElement('button')
    document.body.append(opener)
    onTestFinished(() => opener.remove())
    opener.focus()
    const wrapper = mount(NotificationModal, {
      props: { channelId: 'id', isThread: mode !== 'channel' },
      attachTo: document.body,
      global: {
        stubs: {
          ModalFrame: { template: '<div><button /></div>' },
          ModalSection: true,
          NotificationStateSelector: true,
          ThreadNotificationStateSelector: true,
          UserNotificationList: true
        }
      }
    })
    wrapper.get('button').element.focus()
    if (mode === 'inactive') primaryView.value.channelId = 'other'
    if (mode === 'removed') opener.remove()
    wrapper.unmount()
    await flushPromises()
    expect(document.activeElement === opener).toBe(
      mode === 'channel' || mode === 'thread'
    )
  }
)
