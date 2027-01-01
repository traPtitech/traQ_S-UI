import { ref } from 'vue'

import { mount } from '@vue/test-utils'
import { onTestFinished } from 'vitest'

import { useMeStore } from '/@/store/domain/me'
import useInitialFetch from '/@/views/composables/useInitialFetch'

const { tasks, ready, login, prefetch } = vi.hoisted(() => {
  const task = () => vi.fn().mockResolvedValue(undefined)
  const tasks = {
    fetchChannels: task(),
    fetchUsers: task(),
    fetchUserGroups: task(),
    fetchStamps: task(),
    prepareMarkdown: task(),
    fetchUnreadChannels: task(),
    fetchSubscriptions: task(),
    fetchViewStates: task(),
    fetchStarredChannels: task(),
    fetchClipFolders: task(),
    fetchRooms: task(),
    fetchStampHistory: task(),
    fetchStampRecommendations: task(),
    fetchStampPalettes: task()
  }
  return {
    tasks,
    ready: new Set<() => void>(),
    login: vi.fn<(after: () => void) => void>(),
    prefetch: vi.fn()
  }
})

vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'index', query: {} })
}))
vi.mock('/@/router', () => ({
  RouteName: { Index: 'index', ClipFolders: 'clips' }
}))
vi.mock('/@/lib/markdown/markdown', () => ({
  prepareMarkdown: tasks.prepareMarkdown
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: (_: string, callback: () => void) => ready.add(callback),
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
vi.mock('/@/store/entities/users', () => ({ useUsersStore: () => tasks }))
vi.mock('/@/store/entities/channels', () => ({ useChannelsStore: () => tasks }))
vi.mock('/@/store/entities/stamps', () => ({ useStampsStore: () => tasks }))
vi.mock('/@/store/entities/groups', () => ({ useGroupsStore: () => tasks }))
vi.mock('/@/store/entities/stampPalettes', () => ({
  useStampPalettesStore: () => tasks
}))
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => tasks
}))
vi.mock('/@/store/domain/rooms', () => ({ useRoomsStore: () => tasks }))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => tasks
}))
vi.mock('/@/store/domain/viewStates', () => ({
  useViewStatesStore: () => tasks
}))
vi.mock('/@/store/domain/stampHistory', () => ({
  useStampHistory: () => tasks
}))
vi.mock('/@/store/domain/stampRecommendations', () => ({
  useStampRecommendations: () => tasks
}))
vi.mock('/@/store/domain/starredChannels', () => ({
  useStarredChannels: () => tasks
}))

const setup = () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  const authenticatedUserId = ref<string>()
  vi.mocked(useMeStore, { partial: true }).mockReturnValue({
    authenticatedUserId
  })
  const after = vi.fn()
  const wrapper = mount({
    setup() {
      useInitialFetch(after)
      return () => null
    }
  })
  onTestFinished(() => {
    wrapper.unmount()
    vi.useRealTimers()
  })
  const start = login.mock.calls[0]?.[0]
  if (!start) throw new Error('Missing login check')
  return { start, authenticatedUserId, after }
}

it('starts the route and its prerequisites immediately, then loads secondary data once', () => {
  const { start, authenticatedUserId, after } = setup()
  expect(prefetch).not.toHaveBeenCalled()
  authenticatedUserId.value = 'a'
  start()
  start()
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('channel')
  expect(tasks.fetchChannels).toHaveBeenCalledOnce()
  expect(tasks.fetchUserGroups).toHaveBeenCalledOnce()
  expect(tasks.prepareMarkdown).toHaveBeenCalledOnce()
  expect(after).toHaveBeenCalledOnce()
  expect(tasks.fetchRooms).not.toHaveBeenCalled()

  ready.forEach(callback => callback())
  expect(tasks.fetchRooms).toHaveBeenCalledOnce()
  vi.runAllTimers()
  for (const task of Object.values(tasks)) expect(task).toHaveBeenCalledOnce()
})

it('restarts an initialized page when reauthentication switches accounts in place', () => {
  const { start, authenticatedUserId, after } = setup()
  authenticatedUserId.value = 'a'
  start()
  authenticatedUserId.value = 'b'
  expect(tasks.fetchChannels).toHaveBeenCalledTimes(2)
  expect(after).toHaveBeenCalledTimes(2)
  vi.runAllTimers()
  expect(tasks.fetchRooms).toHaveBeenCalledOnce()
})

it('cancels background work on logout and falls back to HTTP when the next socket stalls', () => {
  const { start, authenticatedUserId } = setup()
  authenticatedUserId.value = 'a'
  start()
  authenticatedUserId.value = undefined
  expect(ready.size).toBe(0)
  vi.runAllTimers()
  expect(tasks.fetchRooms).not.toHaveBeenCalled()

  authenticatedUserId.value = 'b'
  start()
  vi.runAllTimers()
  expect(tasks.fetchChannels).toHaveBeenCalledTimes(2)
  expect(tasks.fetchRooms).toHaveBeenCalledOnce()
  expect(ready.size).toBe(0)
})
