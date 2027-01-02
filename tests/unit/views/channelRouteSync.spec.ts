import type * as VueRouter from 'vue-router'
import { effectScope, nextTick, reactive, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { onTestFinished } from 'vitest'

const { socket, api, replace, open, openClip } = await vi.hoisted(async () => ({
  socket: (await import('mitt')).default<Record<string, unknown>>(),
  api: {
    getChannels: vi.fn(),
    getChannel: vi.fn(),
    getMessage: vi.fn(),
    getFile: vi.fn(),
    waitForUsers: vi.fn(),
    getClipFolder: vi.fn(),
    getClipFolders: vi.fn()
  },
  replace: vi.fn(),
  open: vi.fn(),
  openClip: vi.fn()
}))
const isNavigating = ref(false)
const authenticatedUserId = ref('me')
const route = reactive({
  name: 'channel',
  params: { channel: 'home', id: undefined as string | undefined },
  query: { message: 'm' },
  hash: '#anchor'
})
vi.mock('/@/lib/apis', () => ({ default: api }))
vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))
vi.mock('/@/lib/startup', () => ({ measureStartup: vi.fn() }))
vi.mock('vue-router', () => ({ useRoute: () => route }))
vi.mock('@tanstack/vue-query', () => ({
  useQueryClient: () => ({ query: api.getFile })
}))
vi.mock('/@/queries/messageResources', () => ({
  fileMetaOptions: (id: string) => id
}))
vi.mock('/@/composables/dom/useRenderKey', () => ({
  useRenderKey: () => ({ refresh: vi.fn() })
}))
vi.mock('/@/composables/mainView/useNavigationController', () => ({
  default: () => ({ closeNav: vi.fn() })
}))
vi.mock('/@/composables/utils/useFileQuery', () => ({
  useFileQuery: () => ref()
}))
vi.mock('/@/composables/utils/useMessageQuery', () => ({
  useMessageQuery: () => ref()
}))
vi.mock('/@/router', async () => ({
  ...(await import('/@/router/routes')),
  default: { replace },
  RouteName: {
    Channel: 'channel',
    User: 'user',
    ClipFolders: 'clips',
    Message: 'message',
    File: 'file'
  },
  fileQueryKey: 'file',
  isNavigating,
  isFileModalRoute: () => false
}))
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({ getStartupChannelPath: async () => 'home' })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({
    changePrimaryViewToChannel: open,
    changePrimaryViewToClip: openClip
  })
}))
vi.mock('/@/store/ui/modal', () => ({
  useModalStore: () => ({ syncFileModal: vi.fn(), clearModalState: vi.fn() })
}))
vi.mock('/@/store/domain/starredChannels', () => ({
  useStarredChannels: () => ({ starredChannelSet: ref(new Set()) })
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({ subscribedChannels: ref(new Set()) })
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ authenticatedUserId })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({
    usersMap: ref(new Map([['other', { name: 'alice' }]])),
    waitForAvailable: api.waitForUsers
  })
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ fetchMessage: api.getMessage })
}))

const channel = (name: string) => ({
  name,
  id: 'id-' + name,
  children: [],
  parentId: null
})
const home = channel('home')
const created = channel('new')
const setupRoute = async () => {
  vi.resetModules()
  vi.resetAllMocks()
  socket.all.clear()
  replace.mockResolvedValue(undefined)
  isNavigating.value = false
  authenticatedUserId.value = 'me'
  route.name = 'channel'
  route.params.id = undefined
  route.params.channel = 'home'
  const scope = effectScope()
  const pinia = createPinia()
  setActivePinia(pinia)
  onTestFinished(() => {
    scope.stop()
    disposePinia(pinia)
  })
  const { default: useRouteWatcher } =
    await import('/@/views/composables/useRouteWatcher')
  const watcher = scope.run(useRouteWatcher)
  if (!watcher) throw new Error('Missing route watcher')

  return { scope, ...watcher }
}

const setup = async (
  target = 'new',
  duringRefresh = false,
  startup = Promise.resolve()
) => {
  const { triggerRouteParamChange } = await setupRoute()
  const { useChannelsStore } = await import('/@/store/entities/channels')
  const detail = Promise.withResolvers<{ data: typeof created }>()
  api.getChannels.mockResolvedValueOnce({ data: { public: [home] } })
  const refreshed = Promise.withResolvers<unknown>()
  if (duringRefresh) api.getChannels.mockReturnValueOnce(refreshed.promise)
  api.getChannel.mockReturnValueOnce(detail.promise)
  const loading = useChannelsStore().ensure()
  triggerRouteParamChange(startup)
  if (duringRefresh) socket.emit('ready', undefined)
  else socket.emit('CHANNEL_CREATED', { id: created.id })
  route.params.channel = target
  if (!duringRefresh) await loading
  else void loading.catch(() => undefined)
  await flushPromises()

  return { ...detail, refreshed }
}

describe.each(['message', 'file'])('%s links', kind => {
  const setupLink = async (target = created.id, users = Promise.resolve()) => {
    const { triggerRouteParamChange, routeWatcherState } = await setupRoute()
    const { useChannelsStore } = await import('/@/store/entities/channels')
    const detail = Promise.withResolvers<{ data: typeof created }>()
    api.getChannels.mockResolvedValueOnce({
      data: { public: [home], dm: [{ id: 'dm', userId: 'other' }] }
    })
    api.getChannel.mockReturnValueOnce(detail.promise)
    api.waitForUsers.mockReturnValueOnce(users)
    api.getMessage.mockResolvedValue({ id: 'linked', channelId: target })
    api.getFile.mockResolvedValue({ id: 'f', channelId: target })
    route.name = kind
    route.params.id = kind === 'message' ? 'linked' : 'f'
    await nextTick()

    const loading = useChannelsStore().ensure()
    socket.emit('CHANNEL_CREATED', { id: created.id })
    triggerRouteParamChange(loading)
    await loading
    await flushPromises()

    return { detail, routeWatcherState }
  }

  it('waits for a new channel before redirecting and preserves the link target', async () => {
    const { detail, routeWatcherState } = await setupLink()
    expect(routeWatcherState.view).toBe('none')
    expect(replace).not.toHaveBeenCalled()

    detail.resolve({ data: created })
    await flushPromises()
    expect(replace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: '/channels/new',
        query: expect.objectContaining(
          kind === 'message' ? { message: 'linked' } : { file: 'f' }
        )
      })
    )
  })

  it('opens a known channel without waiting for an unrelated creation', async () => {
    const { detail } = await setupLink(home.id)
    expect(replace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: '/channels/home' })
    )
    detail.resolve({ data: created })
    await flushPromises()
    expect(replace).toHaveBeenCalledOnce()
  })

  it('waits for the recipient name before redirecting to a DM', async () => {
    const users = Promise.withResolvers<void>()
    const { detail } = await setupLink('dm', users.promise)
    expect(api.waitForUsers).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()

    users.resolve()
    await flushPromises()
    expect(replace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(
        kind === 'message'
          ? {
              name: 'user',
              params: { user: 'alice' },
              query: { message: 'linked' }
            }
          : {
              path: '/users/alice',
              query: expect.objectContaining({ file: 'f' })
            }
      )
    )
    detail.resolve({ data: created })
    await flushPromises()
  })

  it('keeps a later navigation while a linked channel is loading', async () => {
    const { detail, routeWatcherState } = await setupLink()
    route.name = 'channel'
    route.params.id = undefined
    await flushPromises()
    detail.resolve({ data: created })
    await flushPromises()
    expect(routeWatcherState.view).toBe('main')
    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ channelId: home.id })
    )
    expect(replace).not.toHaveBeenCalled()
  })

  it('uses the route fallback if the channel is still missing after sync', async () => {
    const { detail, routeWatcherState } = await setupLink('missing')
    expect(routeWatcherState.view).toBe('none')
    expect(replace).not.toHaveBeenCalled()
    detail.resolve({ data: created })
    await flushPromises()

    if (kind === 'message') {
      expect(routeWatcherState.view).toBe('not-found')
    } else {
      expect(replace).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          path: '/channels/home',
          query: expect.objectContaining({ file: 'f' })
        })
      )
    }
  })
})

it('resolves a missing channel after the creation already in flight', async () => {
  const detail = await setup()
  expect(replace).not.toHaveBeenCalled()
  detail.resolve({ data: created })
  await flushPromises()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
  expect(api.getChannels).toHaveBeenCalledOnce()
})

it('does not wait for unrelated updates when the path already resolves', async () => {
  const detail = await setup('home')
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: home.id })
  )
  detail.resolve({ data: created })
  await flushPromises()
})

it('waits for the fallback list when the individual channel request fails', async () => {
  const detail = await setup()
  api.getChannels.mockResolvedValueOnce({ data: { public: [home, created] } })
  detail.reject(new Error('offline'))
  await flushPromises()
  expect(replace).not.toHaveBeenCalled()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
})

it('keeps a later navigation while an earlier route waits for a channel', async () => {
  const detail = await setup()
  route.params.channel = 'home'
  await flushPromises()
  detail.resolve({ data: created })
  await flushPromises()
  expect(replace).not.toHaveBeenCalled()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: home.id })
  )
})

it('falls back once when the requested channel is still missing after synchronization', async () => {
  const detail = await setup('missing')
  detail.resolve({ data: created })
  await flushPromises()
  expect(replace).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ path: '/channels/home' })
  )
})

it('waits for a reconnect that began during the channel lookup', async () => {
  const detail = await setup()
  const refreshed = Promise.withResolvers<unknown>()
  api.getChannels.mockReturnValueOnce(refreshed.promise)
  socket.emit('ready', undefined)
  detail.resolve({ data: { ...created, name: 'old' } })
  await flushPromises()
  expect(replace).not.toHaveBeenCalled()
  refreshed.resolve({ data: { public: [home, created] } })
  await flushPromises()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
})

it('includes a creation that starts while waiting for a queued refresh', async () => {
  const detail = await setup('new', true)
  socket.emit('CHANNEL_CREATED', { id: created.id })
  detail.refreshed.resolve({ data: { public: [home] } })
  await flushPromises()
  expect(replace).not.toHaveBeenCalled()
  detail.resolve({ data: created })
  await flushPromises()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
})

it('preserves the route until a failed startup refresh is retried', async () => {
  const startup = Promise.withResolvers<void>()
  const detail = await setup('new', true, startup.promise)
  detail.refreshed.reject(new Error('offline'))
  await flushPromises()
  expect(replace).not.toHaveBeenCalled()
  const { useChannelsStore } = await import('/@/store/entities/channels')
  api.getChannels.mockResolvedValueOnce({ data: { public: [home, created] } })
  await useChannelsStore().refresh()
  startup.resolve()
  await flushPromises()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
})

describe('displayed channel path', () => {
  const parent = { ...home, children: [created.id] }
  const child = { ...created, parentId: home.id }
  const renamed = { ...child, name: 'renamed' }

  const display = async () => {
    const { triggerRouteParamChange } = await setupRoute()
    const { createMemoryHistory, createRouter } =
      await vi.importActual<typeof VueRouter>('vue-router')
    const history = createMemoryHistory()
    const router = createRouter({
      history,
      routes: [{ path: '/channels/:channel(.*)?', component: {} }]
    })
    onTestFinished(() => history.destroy())
    await router.push('/channels/home')
    await router.push('/channels/home/new?message=m#anchor')

    router.beforeEach(() => {
      isNavigating.value = true
    })
    router.afterEach(async (to, _from, failure) => {
      if (!failure) route.params.channel = String(to.params['channel'])

      await nextTick()
      isNavigating.value = false
    })
    replace.mockImplementation(router.replace)

    const { useChannelsStore } = await import('/@/store/entities/channels')
    api.getChannels.mockResolvedValueOnce({ data: { public: [parent, child] } })
    await useChannelsStore().ensure()
    route.params.channel = 'home/new'
    triggerRouteParamChange(Promise.resolve())
    await flushPromises()
    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ channelId: child.id })
    )

    return router
  }

  it.each([true, false])(
    'follows a rename once and preserves the query and hash (list first: %s)',
    async listFirst => {
      const router = await display()
      const list = Promise.withResolvers<unknown>()
      const detail = Promise.withResolvers<unknown>()
      api.getChannels.mockReturnValueOnce(list.promise)
      api.getChannel.mockReturnValueOnce(detail.promise)
      socket.emit('ready', undefined)
      socket.emit('CHANNEL_UPDATED', { id: child.id })

      if (listFirst) list.resolve({ data: { public: [parent, renamed] } })
      else detail.resolve({ data: renamed })

      await flushPromises()
      expect(route.params.channel).toBe('home/renamed')

      if (listFirst) detail.resolve({ data: renamed })
      else list.resolve({ data: { public: [parent, child] } })

      await flushPromises()
      expect(replace).toHaveBeenCalledExactlyOnceWith({
        path: '/channels/home/renamed',
        query: { message: 'm' },
        hash: '#anchor'
      })
      expect(open).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.fullPath).toBe(
        '/channels/home/renamed?message=m#anchor'
      )

      router.back()
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/channels/home')
      expect(open).toHaveBeenLastCalledWith(
        expect.objectContaining({ channelId: home.id })
      )
    }
  )

  it('follows parent and child changes from the list without a socket update', async () => {
    await display()
    const destination = { ...channel('destination'), children: [child.id] }
    api.getChannels.mockResolvedValueOnce({
      data: {
        public: [home, destination, { ...renamed, parentId: destination.id }]
      }
    })
    socket.emit('ready', undefined)
    await flushPromises()
    expect(route.params.channel).toBe('destination/renamed')
    expect(open).toHaveBeenCalledOnce()
  })

  it('follows a second rename while the first URL replacement is pending', async () => {
    const router = await display()
    const pending = Promise.withResolvers<void>()
    router.beforeResolve(async () => {
      await pending.promise
    })
    api.getChannel.mockResolvedValueOnce({ data: { ...parent, name: 'moved' } })
    socket.emit('CHANNEL_UPDATED', { id: parent.id })
    await flushPromises()
    api.getChannel.mockResolvedValueOnce({ data: renamed })
    socket.emit('CHANNEL_UPDATED', { id: child.id })
    await flushPromises()
    expect(replace).toHaveBeenCalledOnce()

    pending.resolve()
    await flushPromises()
    await flushPromises()
    expect(route.params.channel).toBe('moved/renamed')
    expect(open).toHaveBeenCalledOnce()
  })

  it('leaves an in-flight navigation and the next channel alone', async () => {
    const router = await display()
    const pending = Promise.withResolvers<void>()
    router.beforeResolve(() => pending.promise)
    const navigation = router.push('/channels/home')
    await flushPromises()
    api.getChannel.mockResolvedValueOnce({ data: renamed })
    socket.emit('CHANNEL_UPDATED', { id: child.id })
    await flushPromises()
    expect(replace).not.toHaveBeenCalled()

    pending.resolve()
    await navigation
    await flushPromises()
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ channelId: home.id })
    )
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not redirect when the current channel disappears', async () => {
    await display()
    socket.emit('CHANNEL_DELETED', { id: child.id })
    await flushPromises()
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not retry an aborted replacement without another path change', async () => {
    const router = await display()
    router.beforeResolve(() => false)
    api.getChannel.mockResolvedValueOnce({ data: renamed })
    socket.emit('CHANNEL_UPDATED', { id: child.id })
    await flushPromises()
    await flushPromises()
    expect(replace).toHaveBeenCalledOnce()
    expect(route.params.channel).toBe('home/new')
  })
})

describe('clip folder startup', () => {
  const folder = { id: 'folder' }

  const start = async (detailSucceeds = false) => {
    const { scope, triggerRouteParamChange, routeWatcherState } =
      await setupRoute()
    const { useStartupTasks } =
      await import('/@/views/composables/useStartupTasks')
    const { useClipFoldersStore } =
      await import('/@/store/entities/clipFolders')
    const tasks = scope.run(useStartupTasks)
    if (!tasks) throw new Error('Missing startup tasks')

    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const error = { isAxiosError: true, response: { status: 503 } }
    api.getClipFolders.mockRejectedValueOnce(error)
    if (detailSucceeds) {
      api.getClipFolder.mockResolvedValueOnce({ data: folder })
    } else {
      api.getClipFolder.mockRejectedValueOnce(error)
    }

    route.name = 'clips'
    route.params.id = folder.id
    const clips = useClipFoldersStore()
    tasks.start([clips])
    triggerRouteParamChange(Promise.resolve())
    await flushPromises()

    return { tasks, clips, routeWatcherState }
  }

  it('opens the folder immediately if only the detail succeeds', async () => {
    const { routeWatcherState } = await start(true)
    expect(routeWatcherState.view).toBe('main')
    expect(openClip).toHaveBeenCalledOnce()
    expect(api.getClipFolders).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'resolves the view on automatic retry (folder exists: %s)',
    async exists => {
      const { routeWatcherState } = await start()
      expect(routeWatcherState.view).toBe('none')
      api.getClipFolders.mockResolvedValueOnce({ data: exists ? [folder] : [] })
      await vi.runAllTimersAsync()
      expect(routeWatcherState.view).toBe(exists ? 'main' : 'not-found')
      expect(openClip).toHaveBeenCalledTimes(exists ? 1 : 0)
      expect(api.getClipFolder).toHaveBeenCalledOnce()
    }
  )

  it('resumes on manual retry after exhausting automatic retries', async () => {
    const { tasks, clips, routeWatcherState } = await start()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    api.getClipFolders.mockRejectedValue(new Error('network'))
    await vi.runAllTimersAsync()
    expect(tasks.isFailed(clips)).toBe(true)
    expect(routeWatcherState.view).toBe('none')

    api.getClipFolders.mockResolvedValueOnce({ data: [folder] })
    tasks.retryFailed()
    await flushPromises()
    expect(tasks.isFailed(clips)).toBe(false)
    expect(openClip).toHaveBeenCalledExactlyOnceWith({
      clipFolderId: folder.id
    })
    expect(routeWatcherState.view).toBe('main')
  })

  it.each(['navigation', 'logout'])(
    'ignores the recovered folder after %s',
    async action => {
      await start()
      if (action === 'logout') authenticatedUserId.value = ''
      else {
        route.name = 'channel'
        route.params.id = undefined
      }

      api.getClipFolders.mockResolvedValueOnce({ data: [folder] })
      await vi.runAllTimersAsync()
      expect(openClip).not.toHaveBeenCalled()
    }
  )
})
