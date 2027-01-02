import type { ThreadChannel } from '@traptitech/traq'

import { defineComponent, ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import ChannelSidebar from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelSidebar.vue'
import {
  mockThreadParentMessages,
  mockThreadUnreadChannels,
  mockThreads
} from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/threadList.fixtures'
import UnreadBadge from '/@/components/UI/UnreadBadge.vue'
import type { WebSocketEvent } from '/@/lib/websocket/events'
import type { UnreadChannelState } from '/@/store/domain/subscription'
import { useThreadListStore } from '/@/store/domain/threadList'

import { createThreadDetail } from '../../../../mocks/thread'

const { getThreads, getChannel, queryMessages } = vi.hoisted(() => ({
  getThreads: vi.fn(),
  getChannel: vi.fn(),
  queryMessages: vi.fn()
}))
const shouldShowSidebar = ref(true)
const messagesMap = ref(new Map(mockThreadParentMessages.map(m => [m.id, m])))
const unreadChannelsMap = ref(new Map<string, UnreadChannelState>())

vi.mock(import('/@/lib/apis'), async importOriginal => {
  const original = await importOriginal()
  vi.spyOn(original.default, 'getThreads').mockImplementation(getThreads)
  vi.spyOn(original.default, 'getChannel').mockImplementation(getChannel)
  vi.spyOn(original.default, 'queryMessages').mockImplementation(queryMessages)
  return original
})
const wsListener = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')
  return mitt<
    Pick<
      WebSocketEvent,
      'THREAD_CREATED' | 'THREAD_UPDATED' | 'CHANNEL_DELETED'
    > & { reconnect: void }
  >()
})

vi.mock('/@/lib/websocket', () => ({ wsListener }))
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
  useMessagesStore: () => ({
    messagesMap,
    createMessageOwner: () => ({
      add: vi.fn(),
      delete: vi.fn(),
      dispose: vi.fn()
    }),
    extendMessagesMap: (messages: typeof mockThreadParentMessages) => {
      for (const message of messages) messagesMap.value.set(message.id, message)
    }
  })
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
  getChannel.mockReset()
  queryMessages.mockReset()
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
  useThreadListStore(pinia)
  onTestFinished(() => disposePinia(pinia))
  return mount(CachedSidebar, {
    props: { channelId: 'general', onChannelPage: true },
    global: {
      plugins: [boolAttr, pinia],
      stubs: {
        ChannelThreadsSidebarSubscription: true,
        RenderContent: { props: ['content'], template: '<p>{{ content }}</p>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UserIconEllipsisList: true
      }
    }
  })
}

test.each(['reopen', 'reconnect'])(
  'loads visible excerpts once and retries missing ones on %s',
  async retry => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })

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
    const uncachedMessage = messagesMap.value.get(
      uncachedThread.parentMessageId
    )
    if (!uncachedMessage) throw new Error('Missing parent message fixture')
    messagesMap.value.delete(uncachedMessage.id)
    const missingThread = {
      ...uncachedThread,
      id: 'missing',
      parentMessageId: 'missing-message'
    }
    const data = [cachedThread, uncachedThread, missingThread]
    const initialPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
    getThreads
      .mockReturnValueOnce(initialPage.promise)
      .mockResolvedValue({ data })
    queryMessages
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: [uncachedMessage] })
    const sidebar = mountSidebar()
    await flushPromises()
    expect(getThreads).not.toHaveBeenCalled()
    await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
    expect(getThreads).toHaveBeenCalledExactlyOnceWith(
      'general',
      true,
      100,
      0,
      'createdAt',
      { signal: expect.any(AbortSignal) }
    )
    expect(queryMessages).not.toHaveBeenCalled()

    expect(sidebar.get('[role="status"]').text()).toBe('読み込み中…')
    expect(getThreads).toHaveBeenCalledTimes(1)
    initialPage.resolve({ data })
    await flushPromises()
    const card = (id: string) =>
      sidebar.get(`a[href="/channels/general/${id}"]`)
    const setCardVisibility = async (id: string, isIntersecting = true) => {
      const target = card(id).element
      const notify = observers.get(target)
      if (!notify) throw new Error('Missing card observer')
      notify(
        [{ target, isIntersecting } as IntersectionObserverEntry],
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

    await setCardVisibility(cachedThread.id)
    expect(queryMessages).not.toHaveBeenCalled()
    await setCardVisibility(uncachedThread.id)
    await setCardVisibility(missingThread.id)
    vi.advanceTimersToNextFrame()
    await flushPromises()
    const request = {
      messageIds: [uncachedMessage.id, missingThread.parentMessageId]
    }
    expect(queryMessages).toHaveBeenCalledExactlyOnceWith(request, {
      signal: expect.any(AbortSignal)
    })
    const uncachedText = card(uncachedThread.id).text()
    expect(uncachedText).toContain(uncachedThread.name)
    expect(uncachedText).not.toContain(uncachedMessage.content)
    expect(uncachedText.match(/@unknown/g)).toHaveLength(1)
    expect(card(uncachedThread.id).find('time').exists()).toBe(false)

    await setCardVisibility(uncachedThread.id, false)
    await setCardVisibility(uncachedThread.id)
    vi.advanceTimersToNextFrame()
    expect(queryMessages).toHaveBeenCalledTimes(1)

    if (retry === 'reopen') {
      await sidebar
        .get('button[aria-label="サイドバーを閉じる"]')
        .trigger('click')
      shouldShowSidebar.value = true
      await flushPromises()
      await setCardVisibility(uncachedThread.id)
      await setCardVisibility(missingThread.id)
    } else {
      wsListener.emit('reconnect')
      await flushPromises()
    }

    vi.advanceTimersToNextFrame()
    await flushPromises()
    expect(card(missingThread.id).find('time').exists()).toBe(false)
    expect(queryMessages).toHaveBeenCalledTimes(2)
    expect(queryMessages).toHaveBeenLastCalledWith(request, {
      signal: expect.any(AbortSignal)
    })
    expect(card(uncachedThread.id).text()).toContain(uncachedMessage.content)
  }
)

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
    await openThreads()
    const previousSignal = getThreads.mock.calls[0]?.[5].signal as AbortSignal

    if (!isVisible) shouldShowSidebar.value = false
    await flushPromises()
    wsListener.emit('reconnect')
    await flushPromises()
    expect(previousSignal.aborted).toBe(true)

    if (!isVisible) {
      expect(getThreads).toHaveBeenCalledTimes(1)
      shouldShowSidebar.value = true
      await flushPromises()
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
  const [original, created] = mockThreads
  if (!original || !created) throw new Error('Missing thread fixture')
  getThreads.mockResolvedValue({ data: [original] })
  const sidebar = mountSidebar()
  await flushPromises()
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  await flushPromises()

  getChannel.mockResolvedValue({
    data: createThreadDetail({ ...created, parentId: 'general' })
  })
  wsListener.emit('THREAD_CREATED', { ...created, parentChannelId: 'general' })
  await flushPromises()
  expect(sidebar.text()).toMatch(/アクティブ\s*\(2\)/)
  expect(sidebar.text()).toContain(created.name)

  const renamed = { ...created, name: '話題を整理する' }
  getChannel.mockResolvedValue({
    data: createThreadDetail({ ...renamed, parentId: 'general' })
  })
  wsListener.emit('THREAD_UPDATED', { ...renamed, parentChannelId: 'general' })
  await flushPromises()
  expect(sidebar.text()).toContain(renamed.name)
  expect(sidebar.text()).not.toContain(created.name)

  const search = sidebar.get<HTMLInputElement>(
    'input[placeholder="タイトルを検索"]'
  )
  await search.setValue('話題')
  getChannel.mockResolvedValue({
    data: createThreadDetail({
      ...renamed,
      parentId: 'general',
      archived: true
    })
  })
  wsListener.emit('THREAD_UPDATED', { ...renamed, parentChannelId: 'general' })
  await flushPromises()
  expect(search.element.value).toBe('話題')
  expect(sidebar.text()).toMatch(/アクティブ\s*\(0\)/)
  expect(sidebar.text()).not.toContain(renamed.name)

  const archiveToggle = sidebar.get(
    'button[title="アーカイブ済みのスレッドのみ表示"]'
  )
  await archiveToggle.trigger('click')
  expect(sidebar.text()).toMatch(/アーカイブ済み\s*\(1\)/)
  expect(sidebar.text()).toContain(renamed.name)

  getChannel.mockResolvedValue({
    data: createThreadDetail({ ...renamed, parentId: 'general' })
  })
  wsListener.emit('THREAD_UPDATED', { ...renamed, parentChannelId: 'general' })
  await flushPromises()
  expect(sidebar.text()).toMatch(/アーカイブ済み\s*\(0\)/)
  await archiveToggle.trigger('click')
  expect(sidebar.text()).toMatch(/アクティブ\s*\(1\)/)
  expect(sidebar.text()).toContain(renamed.name)
  expect(getThreads).toHaveBeenCalledTimes(1)
  expect(getChannel).toHaveBeenCalledTimes(4)
})

test('pauses synchronization while the page is inactive and reloads on return', async () => {
  const [previous, created] = mockThreads
  if (!previous || !created) throw new Error('Missing thread fixture')

  getThreads.mockResolvedValue({ data: [previous] })
  const sidebar = mountSidebar()
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  await flushPromises()

  await sidebar.setProps({ onChannelPage: false })
  wsListener.emit('THREAD_CREATED', { ...created, parentChannelId: 'general' })
  wsListener.emit('THREAD_UPDATED', { ...previous, parentChannelId: 'general' })
  wsListener.emit('reconnect')
  await flushPromises()
  expect(getThreads).toHaveBeenCalledTimes(1)
  expect(getChannel).not.toHaveBeenCalled()

  const refreshed = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads.mockReturnValueOnce(refreshed.promise)
  await sidebar.setProps({ onChannelPage: true })
  expect(sidebar.text()).toContain(previous.name)
  refreshed.resolve({ data: [previous, created] })
  await flushPromises()
  expect(sidebar.text()).toContain(created.name)
  expect(getThreads).toHaveBeenCalledTimes(2)
})

test('cancels on close and fetches the current parent on reopen', async () => {
  getThreads
    .mockReturnValueOnce(Promise.withResolvers<unknown>().promise)
    .mockResolvedValue({ data: [] })
  const sidebar = mountSidebar()
  await sidebar.get('button[aria-label="スレッド一覧"]').trigger('click')
  const signal = getThreads.mock.calls[0]?.[5].signal as AbortSignal
  await sidebar.get('button[aria-label="サイドバーを閉じる"]').trigger('click')
  expect(signal.aborted).toBe(true)

  await sidebar.setProps({ channelId: 'other-channel' })
  expect(getThreads).toHaveBeenCalledTimes(1)
  shouldShowSidebar.value = true
  await flushPromises()
  expect(getThreads.mock.calls.map(call => call[0])).toEqual([
    'general',
    'other-channel'
  ])
})
