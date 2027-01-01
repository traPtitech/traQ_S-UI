import { mount } from '@vue/test-utils'

import ChannelViewContentMain from '/@/components/Main/MainView/ChannelView/ChannelViewContent/ChannelViewContentMain.vue'

const { flag, scrollToLatest, replace } = vi.hoisted(() => ({
  flag: { enabled: false },
  scrollToLatest: vi.fn(),
  replace: vi.fn()
}))

vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({ channelIdToLink: () => '/channels/test' })
}))
vi.mock('/@/store/app/featureFlagSettings', () => ({
  useFeatureFlagSettings: () => ({
    featureFlags: { value: { message_scroll_anchor: flag } }
  })
}))
vi.mock('/@/components/Main/MainView/MessageInput/MessageInput.vue', () => ({
  default: { name: 'MessageInput', template: '<div />', emits: ['posted'] }
}))
vi.mock(
  '/@/components/Main/MainView/MessagesScroller/ChannelMessages.vue',
  () => ({
    default: { template: '<div />', methods: { scrollToLatest } }
  })
)

it('仮想表示で開いているチャンネルへの投稿だけ最新位置に戻す', async () => {
  const wrapper = mount(ChannelViewContentMain, {
    props: {
      channelId: 'test',
      pinnedMessages: [],
      typingUsers: [],
      showThreadButton: true
    }
  })
  const input = wrapper.getComponent({ name: 'MessageInput' })

  input.vm.$emit('posted', 'test')
  flag.enabled = true
  input.vm.$emit('posted', 'other')
  expect(scrollToLatest).not.toHaveBeenCalled()

  input.vm.$emit('posted', 'test')
  expect(scrollToLatest).toHaveBeenCalledTimes(1)

  await wrapper.setProps({ entryMessageId: 'entry' })
  input.vm.$emit('posted', 'test')
  expect(replace).toHaveBeenCalledWith('/channels/test')
  wrapper.unmount()
})
