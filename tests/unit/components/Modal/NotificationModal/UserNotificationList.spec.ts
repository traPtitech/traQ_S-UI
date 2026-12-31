import { UserAccountState, UserPermission } from '@traptitech/traq'

import { ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import UserNotificationList from '/@/components/Modal/NotificationModal/UserNotificationList.vue'

const { getSubscribers, editSubscribers, addErrorToast, listeners } =
  vi.hoisted(() => ({
    getSubscribers: vi.fn(),
    editSubscribers: vi.fn(),
    addErrorToast: vi.fn(),
    listeners: new Map<string, (event: { id: string }) => void>()
  }))

vi.mock('/@/lib/apis', () => ({
  default: {
    getChannelSubscribers: getSubscribers,
    editChannelSubscribers: editSubscribers
  },
  buildUserIconPath: (id: string) => `/avatars/${id}`
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: (event: string, listener: (event: { id: string }) => void) =>
      listeners.set(event, listener),
    off: (event: string) => listeners.delete(event)
  }
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast })
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: ref('me'), detail })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap, fetchUser: vi.fn() })
}))
vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({
    threadsMap: ref(new Map([['thread', { parentId: 'parent' }]]))
  })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap })
}))
vi.mock('/@/composables/modal/useUserModalOpener', () => ({
  useUserModalOpener: () => ({ isClickable: ref(false), openModal: vi.fn() })
}))

const detail = ref({ permissions: [UserPermission.EditChannelSubscription] })
const channelsMap = ref(new Map([['parent', { force: false, topic: '' }]]))
const usersMap = ref(
  new Map([
    [
      'alice',
      {
        id: 'alice',
        name: 'alice',
        displayName: 'Alice',
        iconFileId: 'alice-icon',
        state: UserAccountState.active,
        bot: false
      }
    ]
  ])
)

const mountList = (channelId = 'thread') =>
  mount(UserNotificationList, {
    props: { channelId },
    global: { plugins: [boolAttr], stubs: { AIcon: true } }
  })

beforeEach(() => {
  vi.clearAllMocks()
  getSubscribers.mockReset().mockResolvedValue({ data: [] })
  editSubscribers.mockReset().mockResolvedValue(undefined)
  detail.value.permissions = [UserPermission.EditChannelSubscription]
  channelsMap.value = new Map([['parent', { force: false, topic: '' }]])
})
enableAutoUnmount(afterEach)

it('keeps initially subscribed users first when opening a shared list', async () => {
  usersMap.value.set('bob', {
    id: 'bob',
    name: 'bob',
    displayName: 'Bob',
    iconFileId: 'bob-icon',
    state: UserAccountState.active,
    bot: false
  })
  onTestFinished(() => {
    usersMap.value.delete('bob')
  })
  getSubscribers.mockResolvedValueOnce({ data: ['bob'] })
  mountList()
  await flushPromises()

  const modal = mountList()
  const order = () =>
    modal.findAll('[role="switch"]').map(item => item.attributes('aria-label'))
  const bob = modal.get('[aria-label="bobの通知設定"]')

  expect(order()).toEqual(['bobの通知設定', 'aliceの通知設定'])
  expect(bob.attributes('aria-checked')).toBe('true')

  await bob.trigger('click')
  await flushPromises()

  expect(bob.attributes('aria-checked')).toBe('false')
  expect(order()).toEqual(['bobの通知設定', 'aliceの通知設定'])
})

it('refreshes the thread list on a parent force change but not a topic edit', async () => {
  const wrapper = mountList()
  await flushPromises()
  const toggle = wrapper.get('[role="switch"]')
  expect(toggle.attributes('aria-checked')).toBe('false')

  channelsMap.value.set('parent', { force: false, topic: 'updated' })
  await flushPromises()
  expect(getSubscribers).toHaveBeenCalledOnce()

  getSubscribers.mockResolvedValueOnce({ data: ['alice'] })
  channelsMap.value.set('parent', { force: true, topic: 'updated' })
  await flushPromises()
  expect(getSubscribers).toHaveBeenCalledTimes(2)
  expect(toggle.attributes('aria-checked')).toBe('true')
})

it('blocks editing until loaded and uses lazy user icons with keyboard access', async () => {
  getSubscribers.mockResolvedValueOnce({ data: ['alice'] })
  const wrapper = mountList()
  expect(wrapper.get('[role="status"]').text()).toContain('読み込み中')
  expect(wrapper.find('[role="switch"]').exists()).toBe(false)

  await flushPromises()
  expect(wrapper.get('img').attributes('loading')).toBe('lazy')
  expect(wrapper.get('img').attributes('src')).toBe('/avatars/alice-icon')
  const toggle = wrapper.get('[role="switch"]')
  expect(toggle.attributes('aria-checked')).toBe('true')

  await toggle.trigger('keydown', { key: ' ' })
  await flushPromises()
  expect(editSubscribers).toHaveBeenCalledExactlyOnceWith('thread', {
    off: ['alice']
  })
  expect(toggle.attributes('aria-checked')).toBe('false')
})

it('shares one refresh across consumers after a save and WebSocket notification', async () => {
  const wrapper = mountList()
  await flushPromises()

  const write = Promise.withResolvers<void>()
  editSubscribers.mockReturnValueOnce(write.promise)
  const toggle = wrapper.get('[role="switch"]')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-disabled')).toBe('true')

  const sidebar = mountList()
  listeners.get('THREAD_SUBSCRIBERS_CHANGED')?.({ id: 'thread' })
  getSubscribers.mockResolvedValueOnce({ data: ['alice'] })
  write.resolve()
  await flushPromises()

  expect(editSubscribers).toHaveBeenCalledExactlyOnceWith('thread', {
    on: ['alice']
  })
  expect(getSubscribers).toHaveBeenCalledTimes(2)
  expect(toggle.attributes('aria-checked')).toBe('true')
  expect(sidebar.get('[role="switch"]').attributes('aria-checked')).toBe('true')
})

it('holds the last known value on failure and refreshes on a parent default change', async () => {
  getSubscribers.mockResolvedValueOnce({ data: ['alice'] })
  const wrapper = mountList()
  await flushPromises()
  const toggle = wrapper.get('[role="switch"]')

  editSubscribers.mockRejectedValueOnce(new Error('network'))
  await toggle.trigger('click')
  await flushPromises()
  expect(toggle.attributes('aria-checked')).toBe('true')
  expect(addErrorToast).toHaveBeenCalled()

  getSubscribers.mockRejectedValueOnce(new Error('network'))
  const consoleError = vi.spyOn(console, 'error').mockReturnValue(undefined)
  try {
    listeners.get('THREAD_DEFAULT_SUBSCRIBERS_CHANGED')?.({ id: 'parent' })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('取得に失敗')
    expect(toggle.attributes('aria-checked')).toBe('true')
  } finally {
    consoleError.mockRestore()
  }

  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(toggle.attributes('aria-checked')).toBe('false')
})

it('distinguishes forced channels from loading and resumes after force is removed', async () => {
  const wrapper = mountList('parent')
  await flushPromises()
  expect(wrapper.find('[role="switch"]').exists()).toBe(true)

  channelsMap.value.set('parent', { force: true, topic: '' })
  await flushPromises()
  expect(wrapper.get('[role="status"]').text()).toBe('強制通知チャンネル')
  expect(wrapper.find('[role="switch"]').exists()).toBe(false)

  channelsMap.value.set('parent', { force: false, topic: '' })
  await flushPromises()
  expect(wrapper.find('[role="switch"]').exists()).toBe(true)
})

it('shares one follow-up request for changes during the post-save read', async () => {
  const sidebar = mountList()
  const modal = mountList()
  await flushPromises()

  const pending = Promise.withResolvers<{ data: string[] }>()
  getSubscribers.mockReturnValueOnce(pending.promise)
  await modal.get('[role="switch"]').trigger('click')
  await flushPromises()

  listeners.get('THREAD_SUBSCRIBERS_CHANGED')?.({ id: 'thread' })
  listeners.get('THREAD_DEFAULT_SUBSCRIBERS_CHANGED')?.({ id: 'parent' })
  listeners.get('THREAD_SUBSCRIBERS_CHANGED')?.({ id: 'thread' })
  expect(getSubscribers).toHaveBeenCalledTimes(2)

  getSubscribers.mockResolvedValueOnce({ data: ['alice'] })
  pending.resolve({ data: [] })
  await flushPromises()

  expect(getSubscribers).toHaveBeenCalledTimes(3)
  expect(sidebar.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  expect(modal.get('[role="switch"]').attributes('aria-checked')).toBe('true')
})
