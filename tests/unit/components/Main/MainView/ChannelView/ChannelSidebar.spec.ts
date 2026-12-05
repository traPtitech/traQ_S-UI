import type { ThreadChannel, UnreadChannel } from '@traptitech/traq'

import { ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { AxiosError } from 'axios'

import boolAttr from '/@/bool-attr'
import ChannelSidebar from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelSidebar.vue'
import {
  mockThreadParentMessages,
  mockThreadUnreadChannels,
  mockThreads
} from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/threadListFixtures'

const { getThreads, fetchMessage, websocket } = vi.hoisted(() => ({
  getThreads: vi.fn(),
  fetchMessage: vi.fn(),
  websocket: { reconnect: vi.fn<() => void>() }
}))
const shouldShowSidebar = ref(true)
const messagesMap = ref(new Map(mockThreadParentMessages.map(m => [m.id, m])))
const unreadChannelsMap = ref(new Map<string, UnreadChannel>())

vi.mock(import('/@/lib/apis'), async importOriginal => {
  const original = await importOriginal()
  vi.spyOn(original.default, 'getThreads').mockImplementation(getThreads)
  return original
})
vi.mock('/@/lib/websocket', async () => {
  const { default: mitt } = await import('mitt')
  const wsListener = mitt<{ reconnect: void }>()
  websocket.reconnect.mockImplementation(() => wsListener.emit('reconnect'))
  return { wsListener }
})
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/ChannelInformationSidebar.vue',
  () => ({ default: { render: () => null } })
)
vi.mock('/@/composables/mainView/useSidebar', () => ({
  default: () => ({
    openSidebar: () => (shouldShowSidebar.value = true),
    closeSidebar: () => (shouldShowSidebar.value = false),
    shouldShowSidebar
  })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: ref(false) })
}))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({ channelIdToPathString: (id: string) => id })
}))
vi.mock('/@/router', () => ({
  constructChannelPath: (path: string) => `/channels/${path}`
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({ unreadChannelsMap })
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ messagesMap, fetchMessage })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap: ref(new Map()) })
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  shouldShowSidebar.value = true
  messagesMap.value = new Map(mockThreadParentMessages.map(m => [m.id, m]))
  unreadChannelsMap.value.clear()
  getThreads.mockReset()
  fetchMessage.mockReset()
})

const mountSidebar = () =>
  mount(ChannelSidebar, {
    props: {
      channelId: 'general',
      isSidebarOpenerReady: false,
      pinnedMessages: [],
      activeViewingUsers: [],
      inactiveViewingUsers: []
    },
    global: {
      plugins: [boolAttr],
      stubs: {
        ChannelThreadsSidebarDefaultNotification: true,
        RenderContent: { props: ['content'], template: '<p>{{ content }}</p>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UserIconEllipsisList: true
      }
    }
  })

test('shows cached excerpts and fetches missing ones when their cards become visible', async () => {
  const observers = new Map<Element, IntersectionObserverCallback>()
  class TestIntersectionObserver {
    private target?: Element
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.target = target
      observers.set(target, this.callback)
    }
    disconnect() {
      if (this.target) observers.delete(this.target)
    }
  }
  vi.stubGlobal('IntersectionObserver', TestIntersectionObserver)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })

  const [cachedThread, uncachedThread] = mockThreads
  if (!cachedThread || !uncachedThread)
    throw new Error('Missing thread fixture')
  const uncachedMessage = messagesMap.value.get(uncachedThread.parentMessageId)
  if (!uncachedMessage) throw new Error('Missing parent message fixture')
  messagesMap.value.delete(uncachedMessage.id)
  const data = [cachedThread, uncachedThread]
  const initialPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockReturnValueOnce(initialPage.promise)
    .mockResolvedValue({ data })
  fetchMessage
    .mockRejectedValueOnce(
      Object.assign(new AxiosError(), { response: { status: 404 } })
    )
    .mockImplementationOnce(async () => {
      messagesMap.value.set(uncachedMessage.id, uncachedMessage)
      return uncachedMessage
    })
  const sidebar = mountSidebar()
  await flushPromises()
  expect(getThreads).toHaveBeenCalledExactlyOnceWith(
    'general',
    true,
    100,
    0,
    '-createdAt',
    { signal: expect.any(AbortSignal) }
  )
  expect(fetchMessage).not.toHaveBeenCalled()

  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  expect(sidebar.get('[role="status"]').text()).toBe('読み込み中…')
  expect(getThreads).toHaveBeenCalledTimes(1)
  initialPage.resolve({ data })
  await flushPromises()
  const card = (id: string) => sidebar.get(`a[href="/channels/general/${id}"]`)
  const enterViewport = async (id: string) => {
    const target = card(id).element
    const notify = observers.get(target)
    if (!notify) throw new Error('Missing card observer')
    notify(
      [{ target, isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    )
    await flushPromises()
  }
  expect(card(cachedThread.id).text()).toContain('議題をまとめましょう')
  const unread = mockThreadUnreadChannels.find(
    entry => entry.channelId === cachedThread.id
  )
  if (!unread) throw new Error('Missing unread fixture')
  unreadChannelsMap.value.set(unread.channelId, unread)
  await flushPromises()
  expect(card(cachedThread.id).get('h3 + div').text()).toBe(
    String(unread.count)
  )

  await enterViewport(cachedThread.id)
  expect(fetchMessage).not.toHaveBeenCalled()
  await enterViewport(uncachedThread.id)
  const request = { messageId: uncachedMessage.id }
  expect(fetchMessage).toHaveBeenCalledExactlyOnceWith(request)
  expect(card(uncachedThread.id).text()).toContain(uncachedThread.name)
  expect(card(uncachedThread.id).text()).not.toContain(uncachedMessage.content)

  await sidebar.get('button[aria-label="サイドバーを閉じる"]').trigger('click')
  shouldShowSidebar.value = true
  await flushPromises()
  await enterViewport(uncachedThread.id)
  expect(fetchMessage).toHaveBeenCalledTimes(2)
  expect(fetchMessage).toHaveBeenLastCalledWith(request)
  expect(card(uncachedThread.id).text()).toContain(uncachedMessage.content)
})

test.each([
  { state: 'visible', isVisible: true },
  { state: 'hidden', isVisible: false }
])(
  'restarts a request after reconnecting with the thread tab $state',
  async ({ isVisible }) => {
    const [oldThread, newThread] = mockThreads
    if (!oldThread || !newThread) throw new Error('Missing thread fixture')
    const previousPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
    const nextPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
    getThreads
      .mockReturnValueOnce(previousPage.promise)
      .mockReturnValueOnce(nextPage.promise)
    const sidebar = mountSidebar()
    const openThreads = () =>
      sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
    const previousSignal = getThreads.mock.calls[0]?.[5].signal as AbortSignal

    if (isVisible) await openThreads()
    expect(getThreads).toHaveBeenCalledTimes(1)
    websocket.reconnect()
    await flushPromises()
    expect(previousSignal.aborted).toBe(true)

    if (!isVisible) {
      expect(getThreads).toHaveBeenCalledTimes(1)
      await openThreads()
    }
    expect(getThreads).toHaveBeenCalledTimes(2)
    nextPage.resolve({ data: [newThread] })
    await flushPromises()
    previousPage.resolve({ data: [oldThread] })
    await flushPromises()

    expect(sidebar.text()).toContain(newThread.name)
    expect(sidebar.text()).not.toContain(oldThread.name)
  }
)
