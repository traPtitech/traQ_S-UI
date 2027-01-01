import { effectScope, reactive, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { onTestFinished } from 'vitest'

const { socket, api, replace, open } = await vi.hoisted(async () => ({
  socket: (await import('mitt')).default<Record<string, unknown>>(),
  api: { getChannels: vi.fn(), getChannel: vi.fn() },
  replace: vi.fn(),
  open: vi.fn()
}))
const route = reactive({
  name: 'channel',
  params: { channel: 'home' },
  query: {}
})
vi.mock('/@/lib/apis', () => ({ default: api }))
vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))
vi.mock('/@/lib/startup', () => ({ measureStartup: vi.fn() }))
vi.mock('vue-router', () => ({ useRoute: () => route }))
vi.mock('@tanstack/vue-query', () => ({ useQueryClient: () => ({}) }))
vi.mock('/@/queries/messageResources', () => ({}))
vi.mock('/@/composables/dom/useRenderKey', () => ({}))
vi.mock('/@/composables/mainView/useNavigationController', () => ({
  default: () => ({ closeNav: vi.fn() })
}))
vi.mock('/@/composables/utils/useFileQuery', () => ({
  useFileQuery: () => ref()
}))
vi.mock('/@/composables/utils/useMessageQuery', () => ({
  useMessageQuery: () => ref()
}))
vi.mock('/@/router', () => ({
  default: { replace },
  RouteName: { Channel: 'channel' },
  isFileModalRoute: () => false,
  constructChannelPath: (p: string) => p
}))
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({ getStartupChannelPath: async () => 'home' })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ changePrimaryViewToChannel: open })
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
  useMeStore: () => ({ authenticatedUserId: ref('me') })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap: ref(new Map()) })
}))
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => ({})
}))
vi.mock('/@/store/entities/messages', () => ({ useMessagesStore: () => ({}) }))

const channel = (name: string) => ({
  name,
  id: 'id-' + name,
  children: [],
  parentId: null
})
const home = channel('home')
const created = channel('new')
const setup = async (
  target = 'new',
  duringRefresh = false,
  startup = Promise.resolve()
) => {
  vi.resetModules()
  vi.resetAllMocks()
  socket.all.clear()
  replace.mockResolvedValue(undefined)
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
  const { useChannelsStore } = await import('/@/store/entities/channels')
  const detail = Promise.withResolvers<{ data: typeof created }>()
  api.getChannels.mockResolvedValueOnce({ data: { public: [home] } })
  const refreshed = Promise.withResolvers<unknown>()
  if (duringRefresh) api.getChannels.mockReturnValueOnce(refreshed.promise)
  api.getChannel.mockReturnValueOnce(detail.promise)
  const loading = useChannelsStore().ensureChannels()
  scope.run(() => useRouteWatcher().triggerRouteParamChange(startup))
  if (duringRefresh) socket.emit('ready', undefined)
  else socket.emit('CHANNEL_CREATED', { id: created.id })
  route.params.channel = target
  if (!duringRefresh) await loading
  else void loading.catch(() => undefined)
  await flushPromises()

  return { ...detail, refreshed }
}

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
    expect.objectContaining({ path: 'home' })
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
  await useChannelsStore().refreshChannels()
  startup.resolve()
  await flushPromises()
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ channelId: created.id })
  )
})
