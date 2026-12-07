import type { ThreadChannel, UnreadChannel } from '@traptitech/traq'

import { defineComponent, ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { AxiosError } from 'axios'
import { createPinia, disposePinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import ChannelSidebar from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelSidebar.vue'
import ChannelThreadsSidebar from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/ChannelThreadsSidebar.vue'
import {
  mockThreadParentMessages,
  mockThreadUnreadChannels,
  mockThreads
} from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/threadList.fixtures'
import UnreadBadge from '/@/components/UI/UnreadBadge.vue'
import type { WebSocketEvent } from '/@/lib/websocket/events'
import { useChannelThreadListsStore } from '/@/store/entities/channelThreadLists'

const { getThreads, fetchMessage, websocket } = vi.hoisted(() => ({
  getThreads: vi.fn(),
  fetchMessage: vi.fn(),
  websocket: {
    reconnect: vi.fn<() => void>(),
    threadCreated: vi.fn<(id: string) => void>(),
    threadUpdated: vi.fn<(id: string) => void>()
  }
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
  const wsListener = mitt<
    Pick<WebSocketEvent, 'THREAD_CREATED' | 'THREAD_UPDATED'> & {
      reconnect: void
    }
  >()
  websocket.reconnect.mockImplementation(() => wsListener.emit('reconnect'))
  websocket.threadCreated.mockImplementation(id =>
    wsListener.emit('THREAD_CREATED', { id })
  )
  websocket.threadUpdated.mockImplementation(id =>
    wsListener.emit('THREAD_UPDATED', { id })
  )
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
afterEach(() => vi.useRealTimers())

beforeEach(() => {
  shouldShowSidebar.value = true
  messagesMap.value = new Map(mockThreadParentMessages.map(m => [m.id, m]))
  unreadChannelsMap.value.clear()
  getThreads.mockReset()
  fetchMessage.mockReset()
})

const CachedSidebar = defineComponent({
  components: { ChannelSidebar },
  props: {
    onChannelPage: Boolean,
    channelId: { type: String, required: true }
  },
  template: `
    <KeepAlive>
      <ChannelSidebar
        v-if="onChannelPage"
        :channel-id="channelId"
        :is-sidebar-opener-ready="false"
        :pinned-messages="[]"
        :active-viewing-users="[]"
        :inactive-viewing-users="[]"
      />
    </KeepAlive>`
})

const mountSidebar = () => {
  const pinia = createPinia()
  // convertToRefsStore のキャッシュをテストごとの Pinia に切り替える。
  useChannelThreadListsStore(pinia)
  onTestFinished(() => disposePinia(pinia))
  return mount(CachedSidebar, {
    props: { channelId: 'general', onChannelPage: true },
    global: {
      plugins: [boolAttr, pinia],
      stubs: {
        ChannelThreadsSidebarDefaultNotification: true,
        RenderContent: { props: ['content'], template: '<p>{{ content }}</p>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UserIconEllipsisList: true
      }
    }
  })
}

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
  const cachedText = card(cachedThread.id).text()
  expect(cachedText).toContain('議題をまとめましょう')
  expect(cachedText).toContain('作成者：@unknown')
  expect(cachedText.match(/@unknown/g)).toHaveLength(2)
  const unread = mockThreadUnreadChannels.find(
    entry => entry.channelId === cachedThread.id
  )
  if (!unread) throw new Error('Missing unread fixture')
  unreadChannelsMap.value.set(unread.channelId, unread)
  await flushPromises()
  const badge = card(cachedThread.id).getComponent(UnreadBadge)
  expect(badge.text()).toBe(String(unread.count))

  await enterViewport(cachedThread.id)
  expect(fetchMessage).not.toHaveBeenCalled()
  await enterViewport(uncachedThread.id)
  const request = { messageId: uncachedMessage.id }
  expect(fetchMessage).toHaveBeenCalledExactlyOnceWith(request)
  const uncachedText = card(uncachedThread.id).text()
  expect(uncachedText).toContain(uncachedThread.name)
  expect(uncachedText).not.toContain(uncachedMessage.content)
  expect(uncachedText.match(/@unknown/g)).toHaveLength(1)
  expect(card(uncachedThread.id).find('time').exists()).toBe(false)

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

test('updates the open list on thread creation, rename, archive and unarchive', async () => {
  vi.useFakeTimers()
  const [original, created] = mockThreads
  if (!original || !created) throw new Error('Missing thread fixture')
  getThreads.mockResolvedValue({ data: [original] })
  const sidebar = mountSidebar()
  await flushPromises()
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  await flushPromises()

  getThreads.mockResolvedValue({ data: [created, original] })
  websocket.threadCreated(created.id)
  await vi.advanceTimersToNextTimerAsync()
  expect(sidebar.text()).toMatch(/アクティブ\s*\(2\)/)
  expect(sidebar.text()).toContain(created.name)

  const renamed = { ...created, name: '話題を整理する' }
  getThreads.mockResolvedValue({ data: [renamed, original] })
  websocket.threadUpdated(renamed.id)
  await vi.advanceTimersToNextTimerAsync()
  expect(sidebar.text()).toContain(renamed.name)
  expect(sidebar.text()).not.toContain(created.name)

  const search = sidebar.get<HTMLInputElement>(
    'input[placeholder="タイトルを検索"]'
  )
  await search.setValue('話題')
  getThreads.mockResolvedValue({
    data: [{ ...renamed, archived: true }, original]
  })
  websocket.threadUpdated(renamed.id)
  await vi.advanceTimersToNextTimerAsync()
  expect(search.element.value).toBe('話題')
  expect(sidebar.text()).toMatch(/アクティブ\s*\(0\)/)
  expect(sidebar.text()).not.toContain(renamed.name)

  const archiveToggle = sidebar.get(
    'button[title="アーカイブ済みのスレッドのみ表示"]'
  )
  await archiveToggle.trigger('click')
  expect(sidebar.text()).toMatch(/アーカイブ済み\s*\(1\)/)
  expect(sidebar.text()).toContain(renamed.name)

  getThreads.mockResolvedValue({ data: [renamed, original] })
  websocket.threadUpdated(renamed.id)
  await vi.advanceTimersToNextTimerAsync()
  expect(sidebar.text()).toMatch(/アーカイブ済み\s*\(0\)/)
  await archiveToggle.trigger('click')
  expect(sidebar.text()).toMatch(/アクティブ\s*\(1\)/)
  expect(sidebar.text()).toContain(renamed.name)
})

test('cancels a scheduled refresh on leaving the page and refreshes once on return', async () => {
  vi.useFakeTimers()
  const [previous, created] = mockThreads
  if (!previous || !created) throw new Error('Missing thread fixture')
  getThreads.mockResolvedValue({ data: [previous] })
  const sidebar = mountSidebar()
  await flushPromises()
  expect(getThreads).toHaveBeenCalledTimes(1)
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  await flushPromises()
  expect(getThreads).toHaveBeenCalledTimes(2)

  const threadSidebar = sidebar.getComponent(ChannelThreadsSidebar)
  const previewRevision = threadSidebar.props('previewRevision')
  websocket.threadUpdated(previous.id)
  await sidebar.setProps({ onChannelPage: false })
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(2)
  websocket.threadCreated(created.id)
  websocket.threadUpdated(previous.id)
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(2)
  websocket.reconnect()
  await flushPromises()
  expect(threadSidebar.props('previewRevision')).toBe(previewRevision)
  expect(getThreads).toHaveBeenCalledTimes(2)

  const refreshed = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads.mockReturnValueOnce(refreshed.promise)
  await sidebar.setProps({ onChannelPage: true })
  expect(sidebar.text()).toContain(previous.name)
  refreshed.resolve({ data: [previous, created] })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(100)
  expect(sidebar.text()).toContain(created.name)
  expect(getThreads).toHaveBeenCalledTimes(3)
})

test('keeps a prefetch on tab close, cancels it on page exit and resumes for the current parent', async () => {
  const prefetch = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockReturnValueOnce(prefetch.promise)
    .mockResolvedValue({ data: [] })
  const sidebar = mountSidebar()
  const signal = getThreads.mock.calls[0]?.[5].signal as AbortSignal
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  await sidebar.get('button[aria-label="サイドバーを閉じる"]').trigger('click')
  expect(signal.aborted).toBe(false)
  expect(getThreads).toHaveBeenCalledTimes(1)

  await sidebar.setProps({ onChannelPage: false })
  expect(signal.aborted).toBe(true)
  await sidebar.setProps({ channelId: 'other-channel' })
  expect(getThreads).toHaveBeenCalledTimes(1)
  await sidebar.setProps({ onChannelPage: true })
  prefetch.resolve({ data: [] })
  await flushPromises()
  expect(getThreads.mock.calls.map(call => call[0])).toEqual([
    'general',
    'other-channel'
  ])
})
