import { effectScope, reactive, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { onTestFinished } from 'vitest'

import { useMeStore } from '/@/store/domain/me'
import { useResource } from '/@/store/utils/resource/useResource'
import useInitialFetch from '/@/views/composables/useInitialFetch'

const { stores, prepareMarkdown, ready, login, prefetch } = vi.hoisted(() => {
  const action = () => vi.fn().mockResolvedValue(undefined)
  const resource = () => ({ ensure: action(), refresh: action() })

  return {
    stores: {
      users: resource(),
      groups: resource(),
      channels: resource(),
      stamps: resource(),
      stampPalettes: resource(),
      stampHistory: resource(),
      stampRecommendations: resource(),
      clipFolders: resource(),
      unread: resource(),
      subscription: resource(),
      viewStates: resource(),
      starredChannels: resource(),
      rooms: resource()
    },
    prepareMarkdown: action(),
    ready: new Set<() => void>(),
    login: vi.fn<(after: () => void) => void>(),
    prefetch: vi.fn()
  }
})

const route = reactive({ name: 'index', query: {} })
vi.mock('vue-router', () => ({
  useRoute: () => route
}))
vi.mock('/@/router', () => ({
  RouteName: { Index: 'index', ClipFolders: 'clips' }
}))
vi.mock('/@/lib/markdown/markdown', () => ({
  prepareMarkdown
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: (event: string, callback: () => void) => {
      if (event === 'ready') ready.add(callback)
    },
    off: (_: string, callback: () => void) => ready.delete(callback)
  }
}))
vi.mock('/@/views/composables/useRequireLogin', () => ({ default: login }))
vi.mock('/@/store/domain/channelMessagesCache', () => ({
  useChannelMessagesCache: () => ({ prefetchLatest: prefetch })
}))
vi.mock('/@/store/domain/me', () => ({ useMeStore: vi.fn() }))
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({ preferredChannelId: ref('channel') })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => stores.users
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => stores.channels
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: () => stores.stamps
}))
vi.mock('/@/store/entities/groups', () => ({
  useGroupsStore: () => stores.groups
}))
vi.mock('/@/store/entities/stampPalettes', () => ({
  useStampPalettesStore: () => stores.stampPalettes
}))
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => stores.clipFolders
}))
vi.mock('/@/store/domain/rooms', () => ({ useRoomsStore: () => stores.rooms }))
vi.mock('/@/store/domain/unread', () => ({
  useUnreadStore: () => stores.unread
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => stores.subscription
}))
vi.mock('/@/store/domain/viewStates', () => ({
  useViewStatesStore: () => stores.viewStates
}))
vi.mock('/@/store/domain/stampHistory', () => ({
  useStampHistory: () => stores.stampHistory
}))
vi.mock('/@/store/domain/stampRecommendations', () => ({
  useStampRecommendations: () => stores.stampRecommendations
}))
vi.mock('/@/store/domain/starredChannels', () => ({
  useStarredChannels: () => stores.starredChannels
}))

const setup = () => {
  route.name = 'index'
  vi.clearAllMocks()
  vi.useFakeTimers()
  const authenticatedUserId = ref<string>()
  vi.mocked(useMeStore, { partial: true }).mockReturnValue({
    authenticatedUserId
  })
  const after = vi.fn()
  let state!: ReturnType<typeof useInitialFetch>
  const wrapper = mount({
    setup() {
      state = useInitialFetch(after)
      return () => null
    }
  })
  onTestFinished(() => {
    wrapper.unmount()
    vi.useRealTimers()
  })
  const start = login.mock.calls[0]?.[0]
  if (!start) throw new Error('Missing login check')
  return { start, authenticatedUserId, after, ...state }
}

it('starts the route and its prerequisites immediately, then loads secondary data once', () => {
  const { start, authenticatedUserId, after } = setup()
  expect(prefetch).not.toHaveBeenCalled()
  authenticatedUserId.value = 'a'
  start()
  start()
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('channel')
  expect(stores.channels.ensure).toHaveBeenCalledOnce()
  expect(stores.groups.ensure).toHaveBeenCalledOnce()
  expect(prepareMarkdown).toHaveBeenCalledOnce()
  expect(after).toHaveBeenCalledOnce()
  expect(stores.rooms.ensure).not.toHaveBeenCalled()

  ready.forEach(callback => callback())
  expect(stores.rooms.ensure).toHaveBeenCalledOnce()
  vi.runAllTimers()
  for (const store of Object.values(stores)) {
    expect(store.ensure).toHaveBeenCalledOnce()
    expect(store.refresh).not.toHaveBeenCalled()
  }
})

it('restarts an initialized page when reauthentication switches accounts in place', () => {
  const { start, authenticatedUserId, after } = setup()
  authenticatedUserId.value = 'a'
  start()
  authenticatedUserId.value = 'b'
  expect(stores.channels.ensure).toHaveBeenCalledTimes(2)
  expect(after).toHaveBeenCalledTimes(2)
  vi.runAllTimers()
  expect(stores.rooms.ensure).toHaveBeenCalledOnce()
})

it('cancels background work on logout and falls back to HTTP when the next socket stalls', () => {
  const { start, authenticatedUserId } = setup()
  authenticatedUserId.value = 'a'
  start()
  authenticatedUserId.value = undefined
  expect(ready.size).toBe(0)
  vi.runAllTimers()
  expect(stores.rooms.ensure).not.toHaveBeenCalled()

  authenticatedUserId.value = 'b'
  start()
  vi.runAllTimers()
  expect(stores.channels.ensure).toHaveBeenCalledTimes(2)
  expect(stores.rooms.ensure).toHaveBeenCalledOnce()
  authenticatedUserId.value = undefined
  expect(ready.size).toBe(0)
})

it('backs off only failed tasks and offers manual recovery after three retries', async () => {
  const { start, hasStartupError, retryFailed } = setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  stores.users.ensure.mockRejectedValueOnce(new Error('offline'))
  for (let i = 0; i < 3; i++) {
    stores.users.refresh.mockRejectedValueOnce(new Error('offline'))
  }

  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
  onTestFinished(() => random.mockRestore())

  start()
  for (const [i, delay] of [1250, 2500, 5000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(stores.users.refresh).toHaveBeenCalledTimes(i)
    expect(hasStartupError.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
  }

  expect(hasStartupError.value).toBe(true)
  expect(stores.users.ensure).toHaveBeenCalledOnce()
  expect(stores.users.refresh).toHaveBeenCalledTimes(3)
  retryFailed()
  await vi.runAllTimersAsync()
  expect(stores.users.refresh).toHaveBeenCalledTimes(4)
  expect(stores.channels.ensure).toHaveBeenCalledOnce()
  expect(hasStartupError.value).toBe(false)
})

it('drops scheduled retries and late failures when the account changes', async () => {
  const { start, authenticatedUserId, hasStartupError } = setup()
  const response = Promise.withResolvers<void>()
  stores.users.ensure.mockRejectedValueOnce(new Error('offline'))
  stores.channels.ensure.mockReturnValueOnce(response.promise)
  authenticatedUserId.value = 'a'
  start()
  await vi.advanceTimersByTimeAsync(10)
  authenticatedUserId.value = 'b'
  response.reject(new Error('offline'))
  await vi.runAllTimersAsync()
  expect(stores.users.ensure).toHaveBeenCalledTimes(2)
  expect(stores.channels.ensure).toHaveBeenCalledTimes(2)
  expect(hasStartupError.value).toBe(false)
})

it.each(['online', 'ready'])(
  'merges the scheduled retry with %s recovery',
  async signal => {
    const { start, authenticatedUserId, hasStartupError } = setup()
    authenticatedUserId.value = 'a'
    stores.channels.ensure.mockRejectedValueOnce(new Error('offline'))
    start()
    await vi.advanceTimersByTimeAsync(10)

    if (signal === 'online') window.dispatchEvent(new Event('online'))
    else ready.forEach(callback => callback())
    expect(stores.channels.refresh).toHaveBeenCalledOnce()
    await vi.runAllTimersAsync()
    expect(stores.channels.refresh).toHaveBeenCalledOnce()
    expect(stores.rooms.ensure).toHaveBeenCalledOnce()
    expect(hasStartupError.value).toBe(false)
  }
)

it.each([401, 403])(
  'leaves a %s response to the authentication flow',
  async status => {
    const { start, hasStartupError } = setup()
    stores.users.ensure.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status }
    })
    start()
    await vi.runAllTimersAsync()
    window.dispatchEvent(new Event('online'))
    expect(stores.users.ensure).toHaveBeenCalledOnce()
    expect(hasStartupError.value).toBe(false)
  }
)

it.each([503, 429])(
  'retries a failed queued sync with data available (HTTP %s)',
  async status => {
    const scope = effectScope()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const first = Promise.withResolvers<number>()
    const load = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce({ isAxiosError: true, response: { status } })
      .mockResolvedValueOnce(2)
    const apply = vi.fn()
    const resource = scope.run(() =>
      useResource({ load, apply, clear: vi.fn() })
    )
    if (!resource) throw new Error('Missing resource')
    stores.channels.ensure.mockImplementation(resource.ensure)
    stores.channels.refresh.mockImplementation(resource.refresh)
    onTestFinished(() => {
      stores.channels.ensure.mockResolvedValue(undefined)
      stores.channels.refresh.mockResolvedValue(undefined)
      scope.stop()
      log.mockRestore()
    })
    const { start, retryFailed, hasStartupError, after } = setup()
    start()
    const completed = vi.fn()
    const channelStartup: Promise<void> = after.mock.calls[0]?.[0]
    void channelStartup.then(completed)
    ready.forEach(cb => cb())
    first.resolve(1)
    await vi.advanceTimersByTimeAsync(10)
    expect(resource.available.value).toBe(true)
    expect(completed).not.toHaveBeenCalled()
    expect(load).toHaveBeenCalledTimes(2)
    if (status === 429) {
      expect(hasStartupError.value).toBe(true)
      retryFailed()
    }
    await vi.runAllTimersAsync()
    expect(completed).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledTimes(3)
    expect(apply).toHaveBeenLastCalledWith(2)
    expect(hasStartupError.value).toBe(false)
  }
)

it('starts all tasks when the browser incorrectly reports being offline', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  onTestFinished(() => online.mockRestore())
  const { start, after, hasStartupError } = setup()
  window.dispatchEvent(new Event('offline'))
  start()
  await vi.runAllTimersAsync()

  for (const store of Object.values(stores)) {
    expect(store.ensure).toHaveBeenCalledOnce()
  }

  await expect(after.mock.calls[0]?.[0]).resolves.toBeUndefined()
  expect(hasStartupError.value).toBe(false)
})

it.each(['manual', 'ready', 'online'])(
  'keeps retries bounded while offline and recovers on %s retry',
  async signal => {
    const { start, hasStartupError, retryFailed } = setup()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    const error = new Error('network')
    stores.channels.ensure.mockRejectedValueOnce(error)
    for (let i = 0; i < 3; i++) {
      stores.channels.refresh.mockRejectedValueOnce(error)
    }

    start()
    await vi.advanceTimersByTimeAsync(100)
    window.dispatchEvent(new Event('offline'))
    await vi.runAllTimersAsync()
    expect(stores.channels.refresh).toHaveBeenCalledTimes(3)
    expect(hasStartupError.value).toBe(true)

    if (signal === 'manual') retryFailed()
    if (signal === 'online') window.dispatchEvent(new Event('online'))
    if (signal === 'ready') ready.forEach(cb => cb())
    expect(stores.channels.refresh).toHaveBeenCalledTimes(4)

    window.dispatchEvent(new Event('online'))
    ready.forEach(cb => cb())
    await vi.runAllTimersAsync()
    expect(stores.channels.refresh).toHaveBeenCalledTimes(4)
    expect(hasStartupError.value).toBe(false)
  }
)

it('drops retries on logout while offline', async () => {
  const { start, authenticatedUserId } = setup()
  authenticatedUserId.value = 'a'
  const pending = Promise.withResolvers<void>()
  stores.channels.ensure.mockReturnValueOnce(pending.promise)
  start()
  window.dispatchEvent(new Event('offline'))
  pending.reject(new Error('network'))
  await vi.advanceTimersByTimeAsync(1)
  authenticatedUserId.value = undefined
  window.dispatchEvent(new Event('online'))
  await vi.runAllTimersAsync()
  expect(stores.channels.refresh).not.toHaveBeenCalled()
  expect(stores.rooms.ensure).not.toHaveBeenCalled()
})

it('recovers stamp history silently and reports failed clips only on the clip page', async () => {
  const { start, hasStartupError, retryFailed } = setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  const error = new Error('network')
  stores.stampHistory.ensure.mockRejectedValueOnce(error)
  stores.clipFolders.ensure.mockRejectedValueOnce(error)
  for (let i = 0; i < 3; i++) {
    stores.stampHistory.refresh.mockRejectedValueOnce(error)
    stores.clipFolders.refresh.mockRejectedValueOnce(error)
  }

  start()
  await vi.runAllTimersAsync()
  expect(stores.stampHistory.refresh).toHaveBeenCalledTimes(3)
  expect(hasStartupError.value).toBe(false)
  route.name = 'clips'
  expect(hasStartupError.value).toBe(true)
  route.name = 'index'
  expect(hasStartupError.value).toBe(false)
  route.name = 'clips'
  retryFailed()
  await vi.runAllTimersAsync()
  expect(stores.clipFolders.refresh).toHaveBeenCalledTimes(4)
  expect(hasStartupError.value).toBe(false)
})

it('deduplicates the clip store across immediate and background startup', async () => {
  const { start } = setup()
  route.name = 'clips'
  start()
  expect(stores.clipFolders.ensure).toHaveBeenCalledOnce()

  ready.forEach(callback => callback())
  await vi.runAllTimersAsync()
  expect(stores.clipFolders.ensure).toHaveBeenCalledOnce()
  expect(stores.clipFolders.refresh).not.toHaveBeenCalled()
})

it('retries Markdown preparation without refetching the stores', async () => {
  const { start, hasStartupError } = setup()
  prepareMarkdown.mockRejectedValueOnce(new Error('offline'))
  start()
  await vi.runAllTimersAsync()

  expect(prepareMarkdown).toHaveBeenCalledTimes(2)
  expect(hasStartupError.value).toBe(false)
  for (const store of Object.values(stores)) {
    expect(store.ensure).toHaveBeenCalledOnce()
    expect(store.refresh).not.toHaveBeenCalled()
  }
})
