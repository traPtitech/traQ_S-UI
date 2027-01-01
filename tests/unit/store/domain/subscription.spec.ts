import { ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'

import { useSubscriptionStore } from '/@/store/domain/subscription'

const {
  fetchThread,
  fetchThreads,
  fetchDefaults,
  saveThread,
  saveDefault,
  listeners
} = vi.hoisted(() => ({
  fetchThread: vi.fn(),
  fetchThreads: vi.fn(),
  fetchDefaults: vi.fn(),
  saveThread: vi.fn(),
  saveDefault: vi.fn(),
  listeners: new Map<
    string,
    (event?: { id: string; until?: { id: string; createdAt: string } }) => void
  >()
}))

vi.mock('/@/lib/apis', () => ({
  default: {
    getMyThreadSubscription: fetchThread,
    getMyThreadSubscriptions: fetchThreads,
    setMyThreadSubscription: saveThread,
    getMyThreadSubscriptionDefaults: fetchDefaults,
    setMyThreadSubscriptionDefault: saveDefault,
    readChannel: vi.fn(),
    getMyUnreadChannels: vi.fn().mockResolvedValue({ data: [] }),
    getMyChannelSubscriptions: vi.fn().mockResolvedValue({ data: [] })
  }
}))

vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: (event: string, listener: () => void) => listeners.set(event, listener)
  }
}))

const channelsMap = ref(new Map<string, { force: boolean }>())
let bothChannelsMapInitialFetchPromise = Promise.resolve()
const threadsMap = ref(new Map<string, { parentId: string }>())

vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    channelsMap,
    dmChannelsMap: ref(new Map()),
    bothChannelsMapInitialFetchPromise
  })
}))

vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({ threadsMap, fetchThread: fetchDetail })
}))

vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: ref('me'), detail: ref() })
}))

vi.mock('/@/store/domain/viewStates', () => ({
  useViewStatesStore: () => ({
    monitoringChannels,
    viewStatesInitialFetchPromise: Promise.resolve()
  })
}))

vi.mock('/@/store/entities/messages', () => ({
  messageMitt: {
    on: (_: string, handler: typeof addMessage) => {
      addMessage = handler
    }
  }
}))

vi.mock('/@/lib/notification/notification', () => ({
  removeNotification: vi.fn()
}))

const cases = [
  {
    fetch: fetchThreads,
    load: 'fetchThreadSubscriptions',
    loadState: 'threadSubscriptionLoadState',
    get: 'getThreadSubscriptionLevel',
    event: 'THREAD_SUBSCRIBERS_CHANGED'
  },
  {
    fetch: fetchDefaults,
    load: 'fetchThreadSubscriptionDefaults',
    loadState: 'threadSubscriptionDefaultLoadState',
    get: 'getThreadSubscriptionDefaultLevel',
    event: 'THREAD_DEFAULT_SUBSCRIBERS_CHANGED'
  }
] as const

describe.each(cases)('$load', ({ fetch, load, loadState, get, event }) => {
  beforeEach(() => {
    vi.clearAllMocks()
    listeners.clear()
    fetchThreads.mockResolvedValue({ data: [] })
    fetchDefaults.mockResolvedValue({ data: [] })
  })

  it('caches explicit levels, defaults to inherit, and replaces stale entries on refresh', async () => {
    fetch.mockResolvedValueOnce({ data: [{ channelId: 'a', level: 0 }] })
    const store = useSubscriptionStore(createPinia())

    await store[load]()

    expect(store[get]('a')).toBe(0)
    expect(store[get]('missing')).toBe(-1)

    await store[load]()

    expect(fetch).toHaveBeenCalledTimes(1)

    await store[load]({ ignoreCache: true })

    expect(store[get]('a')).toBe(-1)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('retries a failed initial fetch', async () => {
    fetch.mockRejectedValueOnce(new Error('network'))
    const store = useSubscriptionStore(createPinia())

    await store[load]()
    expect(store[loadState].value).toBe('error')
    await store[load]()

    expect(store[loadState].value).toBe('ready')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('refreshes on subscription changes and reconnect', async () => {
    const store = useSubscriptionStore(createPinia())

    await store[load]()

    listeners.get(event)?.()

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))

    listeners.get('reconnect')?.()

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  })
})

describe('saveThreadSubscriptionDefaultLevel', () => {
  beforeEach(() => {
    fetchDefaults.mockReset()
    fetchDefaults.mockResolvedValue({
      data: [{ channelId: 'parent', level: 0 }]
    })
    saveDefault.mockReset()
  })

  it('publishes the saved level, clears inherit, and keeps a confirmed value after refresh failure', async () => {
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptionDefaults()
    saveDefault.mockResolvedValue(undefined)

    await store.saveThreadSubscriptionDefaultLevel('parent', 1)
    expect(saveDefault).toHaveBeenCalledWith('parent', { level: 1 })
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(1)

    fetchDefaults.mockRejectedValueOnce(new Error('network'))
    await store.fetchThreadSubscriptionDefaults({ ignoreCache: true })
    expect(store.threadSubscriptionDefaultLoadState.value).toBe('ready')
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(1)

    await store.saveThreadSubscriptionDefaultLevel('parent', -1)
    expect(saveDefault).toHaveBeenLastCalledWith('parent', { level: -1 })
    expect(store.threadSubscriptionDefaultMap.value.has('parent')).toBe(false)
  })

  it('does not save twice or read again while a save is still running', async () => {
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptionDefaults()
    const saved = Promise.withResolvers<void>()
    const reloaded = Promise.withResolvers<{
      data: { channelId: string; level: number }[]
    }>()
    saveDefault.mockReturnValueOnce(saved.promise)
    fetchDefaults.mockReturnValueOnce(reloaded.promise)

    const save = store.saveThreadSubscriptionDefaultLevel('parent', 1)
    await store.saveThreadSubscriptionDefaultLevel('parent', 2)
    const reload = store.fetchThreadSubscriptionDefaults({ ignoreCache: true })
    await flushPromises()
    expect(store.savingThreadSubscriptionDefaults.value.has('parent')).toBe(
      true
    )
    expect(saveDefault).toHaveBeenCalledExactlyOnceWith('parent', { level: 1 })
    expect(fetchDefaults).toHaveBeenCalledTimes(1)
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(0)

    saved.resolve()
    await save
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(1)
    expect(store.savingThreadSubscriptionDefaults.value.has('parent')).toBe(
      false
    )
    reloaded.resolve({ data: [{ channelId: 'parent', level: 1 }] })
    await reload
    expect(fetchDefaults).toHaveBeenCalledTimes(2)
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(1)
  })

  it('retains the previous setting and allows retry after a failed save', async () => {
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptionDefaults()
    saveDefault.mockRejectedValueOnce(new Error('network'))

    await expect(
      store.saveThreadSubscriptionDefaultLevel('parent', 1)
    ).rejects.toThrow('network')
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(0)
    expect(store.savingThreadSubscriptionDefaults.value.has('parent')).toBe(
      false
    )
    await store.saveThreadSubscriptionDefaultLevel('parent', 1)
    expect(store.getThreadSubscriptionDefaultLevel('parent')).toBe(1)
  })
})

describe('saveThreadSubscriptionLevel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchThreads.mockResolvedValue({ data: [] })
    saveThread.mockResolvedValue(undefined)
    fetchThread.mockReset()
  })

  it('requires an initial fetch and keeps the saved level on request failure', async () => {
    const store = useSubscriptionStore(createPinia())
    await store.saveThreadSubscriptionLevel('thread', 1)
    expect(saveThread).not.toHaveBeenCalled()

    await store.fetchThreadSubscriptions()
    await store.saveThreadSubscriptionLevel('thread', 0)
    saveThread.mockRejectedValueOnce(new Error('network'))
    await expect(
      store.saveThreadSubscriptionLevel('thread', 1)
    ).rejects.toThrow('network')
    expect(store.getThreadSubscriptionLevel('thread')).toBe(0)
    expect(store.savingThreadSubscriptions.value.has('thread')).toBe(false)
  })

  it('applies the saved level after a refresh that started before the write', async () => {
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptions()
    await store.saveThreadSubscriptionLevel('thread', 2)
    const refresh = Promise.withResolvers<{
      data: { channelId: string; level: number }[]
    }>()
    fetchThreads.mockReturnValueOnce(refresh.promise)
    const refreshing = store.fetchThreadSubscriptions({ ignoreCache: true })
    const saving = store.saveThreadSubscriptionLevel('thread', -1)
    await store.saveThreadSubscriptionLevel('thread', 0)

    expect(saveThread).toHaveBeenCalledExactlyOnceWith('thread', { level: 2 })
    refresh.resolve({ data: [{ channelId: 'thread', level: 2 }] })
    await Promise.all([refreshing, saving])
    expect(saveThread).toHaveBeenCalledTimes(2)
    expect(saveThread).toHaveBeenLastCalledWith('thread', { level: -1 })
    expect(store.getThreadSubscriptionLevel('thread')).toBe(-1)
  })

  it('updates only the fetched thread and checks for unchanged saves after the read', async () => {
    fetchThreads.mockResolvedValueOnce({
      data: [
        { channelId: 'thread', level: 0 },
        { channelId: 'other', level: 2 }
      ]
    })
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptions()
    const result = Promise.withResolvers<{ data: { level: number } }>()
    fetchThread.mockReturnValueOnce(result.promise)
    const refreshing = store.fetchThreadSubscription('thread')
    const saving = store.saveThreadSubscriptionLevel('thread', 0)
    result.resolve({ data: { level: 1 } })
    await Promise.all([refreshing, saving])

    expect(saveThread).toHaveBeenCalledExactlyOnceWith('thread', { level: 0 })
    expect(store.getThreadSubscriptionLevel('other')).toBe(2)

    fetchThread.mockResolvedValueOnce({ data: { level: -1 } })
    await store.fetchThreadSubscription('thread')
    expect(store.threadSubscriptionMap.value.has('thread')).toBe(false)
    await store.saveThreadSubscriptionLevel('thread', -1)
    expect(saveThread).toHaveBeenCalledOnce()
  })

  it('allows editing a known thread even when the full settings fetch failed', async () => {
    fetchThreads.mockRejectedValueOnce(new Error('network'))
    const store = useSubscriptionStore(createPinia())
    await store.fetchThreadSubscriptions()

    fetchThread.mockResolvedValueOnce({ data: { level: -1 } })
    await store.fetchThreadSubscription('thread')
    expect(store.threadSubscriptionLoadState.value).toBe('error')
    expect(store.isThreadSubscriptionLoaded('other')).toBe(false)
    await store.saveThreadSubscriptionLevel('thread', 1)
    await store.saveThreadSubscriptionLevel('other', 1)
    expect(saveThread).toHaveBeenCalledExactlyOnceWith('thread', { level: 1 })
  })
})

describe('getEffectiveSubscriptionLevel', () => {
  beforeEach(() => {
    channelsMap.value = new Map([['parent', { force: false }]])
    threadsMap.value = new Map([['thread', { parentId: 'parent' }]])
  })

  it.each([0, 1, 2] as const)(
    'prioritizes explicit thread level %i over a forced parent',
    level => {
      const store = useSubscriptionStore(createPinia())
      channelsMap.value.set('parent', { force: true })
      store.threadSubscriptionMap.value.set('thread', level)
      store.threadSubscriptionDefaultMap.value.set('parent', 2)

      expect(store.getEffectiveSubscriptionLevel('thread')).toBe(level)
    }
  )

  it.each([0, 1, 2] as const)(
    'prioritizes default level %i over a forced parent',
    level => {
      const store = useSubscriptionStore(createPinia())
      channelsMap.value.set('parent', { force: true })
      store.threadSubscriptionDefaultMap.value.set('parent', level)

      expect(store.getEffectiveSubscriptionLevel('thread')).toBe(level)
    }
  )

  it.each([0, 1, 2] as const)(
    'inherits parent level %i through explicit inherit settings',
    level => {
      const store = useSubscriptionStore(createPinia())
      store.threadSubscriptionMap.value.set('thread', -1)
      store.threadSubscriptionDefaultMap.value.set('parent', -1)
      store.subscriptionMap.value.set('parent', level)

      expect(store.getEffectiveSubscriptionLevel('thread')).toBe(level)
    }
  )

  it('inherits forced notifications when both settings are omitted', () => {
    const store = useSubscriptionStore(createPinia())
    channelsMap.value.set('parent', { force: true })

    expect(store.getEffectiveSubscriptionLevel('thread')).toBe(2)
  })

  it.each([0, 1, 2] as const)('returns normal channel level %i', level => {
    const store = useSubscriptionStore(createPinia())
    store.subscriptionMap.value.set('parent', level)

    expect(store.getEffectiveSubscriptionLevel('parent')).toBe(level)
  })

  it('returns notified for a forced normal channel', () => {
    const store = useSubscriptionStore(createPinia())
    channelsMap.value.set('parent', { force: true })

    expect(store.getEffectiveSubscriptionLevel('parent')).toBe(2)
  })

  it('defaults to none when the parent has no subscription', () => {
    const store = useSubscriptionStore(createPinia())

    expect(store.getEffectiveSubscriptionLevel('thread')).toBe(0)
  })

  it('returns undefined for missing thread or parent metadata', () => {
    const store = useSubscriptionStore(createPinia())

    expect(store.getEffectiveSubscriptionLevel('unknown')).toBeUndefined()

    channelsMap.value.clear()

    expect(store.getEffectiveSubscriptionLevel('thread')).toBeUndefined()
  })
})

const fetchDetail = vi.fn()
const monitoringChannels = ref(new Set<string>())
let addMessage: (event: {
  message: {
    id: string
    channelId: string
    userId: string
    content: string
    createdAt: string
  }
  isCiting: boolean
}) => void
const post = (id = '1', isCiting = false, channelId = 'thread') =>
  addMessage({
    message: {
      id,
      channelId,
      userId: 'other',
      content: 'hello',
      createdAt: '2026-01-01T00:00:0' + id + 'Z'
    },
    isCiting
  })

it('waits for the initial channel list before classifying new messages', async () => {
  const pending = Promise.withResolvers<void>()
  bothChannelsMapInitialFetchPromise = pending.promise
  onTestFinished(() => {
    bothChannelsMapInitialFetchPromise = Promise.resolve()
  })
  channelsMap.value.clear()
  fetchThreads.mockClear()
  fetchDetail.mockClear()
  const store = useSubscriptionStore(createPinia())
  store.subscriptionMap.value.set('general', 1)

  post('1', false, 'general')
  post('2', false, 'forced')
  await flushPromises()

  expect(store.unreadChannelsMap.value.size).toBe(0)
  expect(fetchThreads).not.toHaveBeenCalled()
  expect(fetchDetail).not.toHaveBeenCalled()

  channelsMap.value.set('general', { force: false })
  channelsMap.value.set('forced', { force: true })
  pending.resolve()
  await flushPromises()

  expect(store.unreadChannelsMap.value.get('general')).toMatchObject({
    count: 1,
    noticeable: false
  })
  expect(store.unreadChannelsMap.value.get('forced')).toMatchObject({
    count: 1,
    noticeable: true
  })
  expect(fetchThreads).not.toHaveBeenCalled()
  expect(fetchDetail).not.toHaveBeenCalled()
})

describe('new thread messages', () => {
  beforeEach(() => {
    monitoringChannels.value.clear()
    channelsMap.value = new Map([['parent', { force: false }]])
    threadsMap.value.clear()
    fetchDetail.mockReset()
  })
  const setup = () => {
    const store = useSubscriptionStore(createPinia())
    store.threadSubscriptionLoadState.value = 'ready'
    store.threadSubscriptionDefaultLoadState.value = 'ready'
    store.subscriptionMap.value.set('parent', 1)
    return store
  }

  it.each([0, 1, 2] as const)(
    'respects explicit level %i without metadata',
    async level => {
      const store = setup()
      store.threadSubscriptionMap.value.set('thread', level)
      post()
      await flushPromises()
      expect(store.unreadChannelsMap.value.has('thread')).toBe(level !== 0)
      expect(fetchDetail).not.toHaveBeenCalled()
    }
  )

  it.each([
    [-1, true],
    [0, false],
    [2, true]
  ] as const)(
    'inherits default %i or falls back to parent',
    async (level, expected) => {
      const store = setup()
      store.threadSubscriptionDefaultMap.value.set('parent', level)
      fetchDetail.mockImplementation(async () =>
        threadsMap.value.set('thread', { parentId: 'parent' })
      )
      post()
      await flushPromises()
      expect(fetchDetail).toHaveBeenCalledWith('thread')
      expect(store.unreadChannelsMap.value.has('thread')).toBe(expected)
    }
  )

  it('does not inherit from the parent when thread subscriptions fail to load', async () => {
    const store = setup()
    threadsMap.value.set('thread', { parentId: 'parent' })
    store.threadSubscriptionLoadState.value = 'loading'
    fetchThreads.mockRejectedValueOnce(new Error('network'))

    post()
    await flushPromises()

    expect(store.threadSubscriptionLoadState.value).toBe('error')
    expect(store.unreadChannelsMap.value.has('thread')).toBe(false)
  })

  it('does not inherit from the parent when thread defaults fail to load', async () => {
    const store = setup()
    threadsMap.value.set('thread', { parentId: 'parent' })
    store.threadSubscriptionMap.value.set('thread', -1)
    store.threadSubscriptionDefaultLoadState.value = 'loading'
    fetchDefaults.mockRejectedValueOnce(new Error('network'))

    post()
    await flushPromises()

    expect(store.threadSubscriptionDefaultLoadState.value).toBe('error')
    expect(store.unreadChannelsMap.value.has('thread')).toBe(false)
  })

  it('keeps pending messages after a partial thread read', async () => {
    const store = setup()
    const pending = Promise.withResolvers<void>()
    fetchDetail.mockReturnValue(pending.promise)

    post('1')
    post('2')
    await flushPromises()

    listeners.get('MESSAGE_READ')?.({
      id: 'thread',
      until: { id: '1', createdAt: '2026-01-01T00:00:01Z' }
    })

    threadsMap.value.set('thread', { parentId: 'parent' })
    pending.resolve()
    await flushPromises()

    expect(store.unreadChannelsMap.value.get('thread')).toMatchObject({
      count: 1,
      oldestMessageId: '2'
    })
  })

  it.each(['read', 'open', 'local', 'later'])(
    'handles %s while resolving a thread',
    async action => {
      const store = setup()
      const pending = Promise.withResolvers<void>()
      fetchDetail.mockReturnValue(pending.promise)
      post()
      await flushPromises()
      expect(fetchDetail).toHaveBeenCalled()
      if (action === 'read') listeners.get('MESSAGE_READ')?.({ id: 'thread' })
      if (action === 'open') {
        monitoringChannels.value.add('thread')
        monitoringChannels.value.clear()
      }
      if (action === 'local') {
        const createdAt = '2026-01-01T00:00:01Z'
        store.unreadChannelsMap.value.set('thread', {
          channelId: 'thread',
          count: 1,
          noticeable: false,
          oldestMessageId: '1',
          since: createdAt,
          updatedAt: createdAt
        })
        await store.readThrough({ channelId: 'thread', id: '1', createdAt })
      }
      post('2', true)
      await flushPromises()
      threadsMap.value.set('thread', { parentId: 'parent' })
      pending.resolve()
      await flushPromises()
      expect(store.unreadChannelsMap.value.get('thread')).toMatchObject({
        count: action === 'later' ? 2 : 1,
        oldestMessageId: action === 'later' ? '1' : '2',
        updatedAt: '2026-01-01T00:00:02Z',
        noticeable: true
      })
    }
  )
})
