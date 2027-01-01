import type { ThreadChannel } from '@traptitech/traq'

import { ref } from 'vue'

import { enableAutoUnmount, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ChannelThreadsSidebarCard from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/ChannelThreadsSidebarCard.vue'
import ChannelThreadsSidebarList from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/ChannelThreadsSidebarList.vue'
import {
  mockThreadParentMessages,
  mockThreadUnreadChannels,
  mockThreadUsers,
  mockThreads
} from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/threadList.fixtures'
import type { ThreadListState } from '/@/store/domain/threadList'

const usersMap = ref(new Map(mockThreadUsers.map(user => [user.id, user])))
const messagesMap = ref(new Map(mockThreadParentMessages.map(m => [m.id, m])))
const unreadChannelsMap = ref(
  new Map(mockThreadUnreadChannels.map(unread => [unread.channelId, unread]))
)

vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({ channelIdToPathString: (id: string) => id })
}))
vi.mock('/@/router', () => ({
  constructChannelPath: (path: string) => `/channels/${path}`
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap })
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({
    messagesMap,
    createMessageOwner: () => ({
      add: vi.fn(),
      delete: vi.fn(),
      dispose: vi.fn()
    })
  })
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({ unreadChannelsMap })
}))

enableAutoUnmount(afterEach)

const mountList = (threadListState: ThreadListState = loadedList()) =>
  mount(ChannelThreadsSidebarList, {
    props: { channelId: 'general', threadListState },
    global: {
      plugins: [boolAttr],
      stubs: { ChannelThreadsSidebarCard: true }
    }
  })
const loadedList = (threads: readonly ThreadChannel[] = mockThreads) => ({
  threads,
  loading: false,
  failed: false
})

test('starts with active threads in API order and switches exclusively to archived threads', async () => {
  const wrapper = mountList()
  const cards = () => wrapper.findAllComponents(ChannelThreadsSidebarCard)
  expect(wrapper.get('h3').text()).toBe('アクティブ (5)')
  expect(cards().map(card => card.props('title'))).toEqual([
    '次回のミーティング',
    'サイドバーのデザイン相談',
    '動作確認メモ',
    'タイトルが長いスレッドをサイドバーに表示したときの省略と折り返しを確認するための相談',
    'リリース後の振り返り'
  ])
  expect(cards()[0]?.props('unread')).toMatchObject({ count: 3 })

  const toggle = wrapper.get('button')
  expect(toggle.attributes('aria-pressed')).toBe('false')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-pressed')).toBe('true')
  expect(wrapper.get('h3').text()).toBe('アーカイブ済み (3)')
  expect(cards()).toHaveLength(3)
  for (const card of cards()) {
    expect(card.props('archived')).toBe(true)
    expect(card.props('unread')).toBeUndefined()
  }
})

test('filters titles and counts, keeps the query across states, and clears it with Escape', async () => {
  const wrapper = mountList()
  const input = wrapper.get('input')
  expect(input.attributes('type')).toBe('text')
  await input.setValue('相談')
  expect(wrapper.get('h3').text()).toBe('アクティブ (2)')
  await wrapper.get('button').trigger('click')
  expect(input.element.value).toBe('相談')
  expect(wrapper.get('h3').text()).toBe('アーカイブ済み (1)')
  await input.trigger('keydown', { key: 'Escape' })
  expect(input.element.value).toBe('')
  expect(wrapper.get('h3').text()).toBe('アーカイブ済み (3)')
})

test('supports one-character partial matches without searching the excerpt or author', async () => {
  const wrapper = mountList()
  const input = wrapper.get('input')
  await input.setValue('次')
  expect(wrapper.get('h3').text()).toBe('アクティブ (1)')
  for (const query of ['PR出しました', 'alice']) {
    await input.setValue(query)
    expect(wrapper.get('h3').text()).toBe('アクティブ (0)')
    expect(wrapper.text()).toContain('一致するスレッドがありません')
    expect(wrapper.findComponent(ChannelThreadsSidebarCard).exists()).toBe(
      false
    )
    expect(wrapper.find('button').exists()).toBe(true)
  }
  await input.setValue('  ')
  expect(wrapper.get('h3').text()).toBe('アクティブ (5)')
})

test('ignores case and surrounding whitespace in the search', async () => {
  const threads = mockThreads
    .slice(0, 1)
    .map(thread => ({ ...thread, name: 'Planning Notes' }))
  const wrapper = mountList(loadedList(threads))
  await wrapper.get('input').setValue('  pLANNING  ')
  expect(wrapper.get('h3').text()).toBe('アクティブ (1)')
  expect(wrapper.getComponent(ChannelThreadsSidebarCard).props('title')).toBe(
    'Planning Notes'
  )
})

test('resets filters and updates link targets when the channel changes', async () => {
  const wrapper = mountList()
  await wrapper.get('input').setValue('相談')
  await wrapper.get('button').trigger('click')
  await wrapper.setProps({ channelId: 'random' })
  expect(wrapper.get('input').element.value).toBe('')
  expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
  expect(wrapper.get('h3').text()).toBe('アクティブ (5)')
  for (const card of wrapper.findAllComponents(ChannelThreadsSidebarCard)) {
    expect(card.props('to')).toMatch(/^\/channels\/random\//)
  }
})

test('keeps the controls and a zero count when the selected state has no threads', async () => {
  const wrapper = mountList(loadedList([]))
  expect(wrapper.get('h3').text()).toBe('アクティブ (0)')
  expect(wrapper.text()).toContain('アクティブなスレッドがありません')
  await wrapper.get('button').trigger('click')
  expect(wrapper.get('h3').text()).toBe('アーカイブ済み (0)')
  expect(wrapper.text()).toContain('アーカイブ済みのスレッドがありません')
  expect(wrapper.find('input').exists()).toBe(true)
})

test('keeps the author separate from the creator and preserves links without excerpts', () => {
  const wrapper = mount(ChannelThreadsSidebarList, {
    props: { channelId: 'general', threadListState: loadedList() },
    global: {
      plugins: [boolAttr],
      stubs: {
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        RenderContent: true
      }
    }
  })

  const cards = wrapper.findAllComponents(ChannelThreadsSidebarCard)
  expect(cards[1]?.text()).toContain('作成者：@bob')
  expect(cards[1]?.text()).toContain('@alice')
  expect(cards[1]?.get('time').attributes('datetime')).toBe(
    '2026-10-29T08:35:00.000Z'
  )

  const missingPreview = cards.find(
    card => card.props('title') === 'リリース後の振り返り'
  )
  expect(missingPreview?.find('time').exists()).toBe(false)
  expect(missingPreview?.attributes('href')).toMatch(/^\/channels\/general\//)
})

test('distinguishes loading and retry from a completed empty result', async () => {
  const wrapper = mountList({
    threads: undefined,
    loading: true,
    failed: false
  })
  expect(wrapper.get('[role="status"]').text()).toContain('読み込み中')
  expect(wrapper.find('h3').exists()).toBe(false)
  await wrapper.setProps({
    threadListState: { threads: undefined, loading: false, failed: true }
  })
  const alert = wrapper.get('[role="alert"]')
  expect(alert.text()).toContain('スレッド一覧を取得できませんでした')
  await alert.get('button').trigger('click')
  expect(wrapper.emitted('retry')).toHaveLength(1)
  await wrapper.setProps({ threadListState: loadedList([]) })
  expect(wrapper.get('h3').text()).toBe('アクティブ (0)')
})
