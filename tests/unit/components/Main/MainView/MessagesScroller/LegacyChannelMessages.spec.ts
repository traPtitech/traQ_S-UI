import { nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'

import LegacyChannelMessages from '/@/components/Main/MainView/MessagesScroller/legacy/LegacyChannelMessages.vue'

const messageIds = ref(['a'])
const isReachedLatest = ref(false)

vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelViewContent/composables/useChannelMessageFetcher',
  () => ({
    default: () => ({
      messageIds,
      isReachedLatest,
      isLoading: ref(false),
      lastLoadingDirection: ref('latter')
    })
  })
)
vi.mock(
  '/@/components/Main/MainView/MessagesScroller/legacy/LegacyMessagesScroller.vue',
  () => ({
    default: {
      props: ['messageIds'],
      template: '<div data-testid="scroller" :data-count="messageIds.length" />'
    }
  })
)
vi.mock(
  '/@/components/Main/MainView/MessagesScroller/composables/useFetchLimit',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/MessageElement/MessageElement.vue',
  () => ({
    default: {}
  })
)
vi.mock('/@/store/entities/channels', () => ({ useChannelsStore: () => ({}) }))
vi.mock('/@/store/entities/messages', () => ({ useMessagesStore: () => ({}) }))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => ({}) }))

const mountMessages = (addedHeight: number) => {
  messageIds.value = ['a']
  isReachedLatest.value = false

  const wrapper = mount(LegacyChannelMessages, {
    props: { channelId: 'channel' }
  })
  onTestFinished(() => wrapper.unmount())

  const scroller = wrapper.get('[data-testid="scroller"]').element
  Object.defineProperties(scroller, {
    clientHeight: { value: 600 },
    scrollHeight: {
      get: () =>
        1800 + (Number(scroller.getAttribute('data-count')) - 1) * addedHeight
    }
  })
  scroller.scrollTop = 1200

  return wrapper
}

it.each([
  { addedHeight: 850, visible: true },
  { addedHeight: 600, visible: false }
])(
  '最終ページ追加後の末尾までの距離が $addedHeight px のとき、スクロールせずにボタンの表示を更新する',
  async ({ addedHeight, visible }) => {
    const wrapper = mountMessages(addedHeight)
    expect(wrapper.vm['farFromBottom']).toBe(true)

    isReachedLatest.value = true
    messageIds.value = ['a', 'b']
    await nextTick()

    expect(wrapper.vm['farFromBottom']).toBe(visible)
  }
)

it('最終ページ取得後に新着で末尾が1画面より遠くなるとボタンを再表示する', async () => {
  const wrapper = mountMessages(400)

  isReachedLatest.value = true
  messageIds.value = ['a', 'b']
  await nextTick()
  expect(wrapper.vm['farFromBottom']).toBe(false)

  messageIds.value.push('c')
  await nextTick()
  expect(wrapper.vm['farFromBottom']).toBe(true)
})
