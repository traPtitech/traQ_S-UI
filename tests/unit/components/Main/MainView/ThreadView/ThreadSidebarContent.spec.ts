import { ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import axios from 'axios'
import type { Emitter } from 'mitt'
import { createPinia, setActivePinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import ThreadSidebarContent from '/@/components/Main/MainView/ThreadView/ThreadSidebar/ThreadSidebarContent.vue'
import ThreadSidebarUsers from '/@/components/Main/MainView/ThreadView/ThreadSidebar/ThreadSidebarUsers.vue'
import apis from '/@/lib/apis'
import { rootChannelId } from '/@/lib/channelTree'
import { wsListener } from '/@/lib/websocket'
import type { WebSocketEvent } from '/@/lib/websocket/events'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'

vi.mock('/@/store/domain/me', () => ({ useMeStore: () => ({ detail }) }))
vi.mock('/@/lib/websocket', async () => {
  const { default: mitt } = await import('mitt')
  return { wsListener: mitt() }
})
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({
    activeUsersMap: ref(new Map()),
    usersMap: ref(new Map())
  })
}))
vi.mock('/@/composables/subscription/useChannelSubscribers', () => ({
  default: () => ({ subscribers, loading, loadFailed })
}))
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/composables/useChannelBots',
  () => ({ default: () => ref([]) })
)

const detail = ref({ permissions: ['edit_thread'] })
const subscribers = ref<Set<string> | undefined>()
const loading = ref(false)
const loadFailed = ref(false)
const firstId = '10000000-0000-4000-8000-000000000001'
const secondId = '10000000-0000-4000-8000-000000000002'
const thread = (id = firstId, name = '元の名前') => ({
  id,
  name,
  parentId: 'parent',
  parentMessageId: 'message',
  creatorId: 'creator',
  archived: false,
  force: false,
  topic: '',
  children: []
})
const response = {
  data: undefined,
  status: 204,
  statusText: 'No Content',
  headers: {},
  config: { headers: {} }
}

beforeEach(() => {
  subscribers.value = new Set()
  loading.value = loadFailed.value = false
  events.all.clear()
  const pinia = createPinia()
  setActivePinia(pinia)
  const threads = useThreadsStore(pinia)
  threads.setThread(thread())
  threads.setThread(thread(secondId, '別の名前'))
  useChannelsStore(pinia).channelsMap.value.set('parent', {
    id: 'parent',
    name: 'parent',
    parentId: rootChannelId,
    archived: false,
    force: false,
    topic: '',
    children: []
  })
  detail.value = { permissions: ['edit_thread'] }
  vi.spyOn(apis, 'editThread').mockResolvedValue(response as never)
  vi.spyOn(axios, 'request').mockRejectedValue(
    new Error('Unexpected API request')
  )
})
afterEach(() => vi.restoreAllMocks())
enableAutoUnmount(afterEach)

const mountSidebar = (channelId = firstId) =>
  mount(ThreadSidebarContent, {
    props: {
      channelId,
      viewerIds: [],
      inactiveViewerIds: [],
      isViewersDetailOpen: false,
      pinnedMessagesCount: 2
    },
    global: {
      plugins: [boolAttr],
      stubs: {
        ThreadSidebarParentMessage: true,
        ChannelInformationSidebarViewers: true,
        ThreadSidebarUsers: true
      }
    }
  })
const button = (wrapper: ReturnType<typeof mountSidebar>, label: string) => {
  const result = wrapper.findAll('button').find(b => b.text() === label)
  if (!result) throw new Error(`Missing button: ${label}`)
  return result
}
const beginEditing = async (
  wrapper: ReturnType<typeof mountSidebar>,
  value: string
) => {
  await wrapper.get('[aria-label="スレッド名を変更"]').trigger('click')
  await wrapper.get('textarea').setValue(value)
}
const events = wsListener as Emitter<WebSocketEvent & { reconnect: void }>
const detailResponse = (value = thread()) => ({
  ...response,
  status: 200,
  statusText: 'OK',
  data: value
})
const mockDetail = (value: ReturnType<typeof thread>) => {
  vi.mocked(axios.request).mockResolvedValueOnce(detailResponse(value))
}
const rejectedEdit = { isAxiosError: true, response: { status: 400 } }

test('displays the confirmed name without waiting for a WS update', async () => {
  mockDetail(thread(firstId, '新しい名前'))
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '新しい名前')
  await button(wrapper, '保存').trigger('click')
  await flushPromises()
  expect(apis.editThread).toHaveBeenCalledExactlyOnceWith(firstId, {
    name: '新しい名前'
  })
  expect(useThreadsStore().threadsMap.value.get(firstId)?.name).toBe(
    '新しい名前'
  )
  expect(wrapper.find('textarea').exists()).toBe(false)
  expect(wrapper.text()).toContain('新しい名前')
})

test('cancels without a request and keeps the draft after a failed save', async () => {
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '破棄する名前')
  await button(wrapper, 'キャンセル').trigger('click')
  expect(apis.editThread).not.toHaveBeenCalled()
  await beginEditing(wrapper, '再試行する名前')
  vi.mocked(apis.editThread).mockRejectedValueOnce(rejectedEdit)
  await button(wrapper, '保存').trigger('click')
  await flushPromises()
  expect(wrapper.get('textarea').element.value).toBe('再試行する名前')
  expect(wrapper.get('[role="alert"]').text()).toContain('名前の保存に失敗')
  expect(useThreadsStore().threadsMap.value.get(firstId)?.name).toBe('元の名前')
  mockDetail(thread(firstId, '再試行する名前'))
  await button(wrapper, '保存').trigger('click')
  await flushPromises()
  expect(apis.editThread).toHaveBeenLastCalledWith(firstId, {
    name: '再試行する名前'
  })
  expect(useThreadsStore().threadsMap.value.get(firstId)?.name).toBe(
    '再試行する名前'
  )
})

test.each([
  [
    { isAxiosError: true, response: { status: 409 } },
    'この名前はすでに使われています'
  ],
  [new Error('offline'), '変更結果を確認できませんでした']
] as const)('keeps the draft and reports %s', async (error, message) => {
  vi.mocked(apis.editThread).mockRejectedValueOnce(error)
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '変更後')

  await button(wrapper, '保存').trigger('click')
  await flushPromises()

  expect(wrapper.get('[role="alert"]').text()).toBe(message)
  expect(wrapper.get('textarea').element.value).toBe('変更後')
})

test('ends editing without a request when saving the current name', async () => {
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '元の名前')
  await button(wrapper, '保存').trigger('click')
  expect(wrapper.find('textarea').exists()).toBe(false)
  expect(apis.editThread).not.toHaveBeenCalled()
})

test('distinguishes an initial error from a failed refresh with cached members', async () => {
  subscribers.value = undefined
  loading.value = true
  const wrapper = mountSidebar()
  const members = wrapper.getComponent(ThreadSidebarUsers)
  expect(members.props('loading')).toBe(true)

  loading.value = false
  loadFailed.value = true
  await flushPromises()
  expect(members.props('loadFailed')).toBe(true)

  subscribers.value = new Set()
  await flushPromises()
  expect(members.props('loadFailed')).toBe(false)
  expect(members.props('userIds')).toEqual([])
})

test('disables duplicate submissions and serializes name/archive actions', async () => {
  let finish!: () => void
  vi.mocked(apis.editThread).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = () => resolve(response as never)
      })
  )
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '保存中')
  await button(wrapper, '保存').trigger('click')
  expect(wrapper.get('textarea').element.readOnly).toBe(true)
  for (const element of wrapper.findAll('button'))
    expect(element.element.disabled).toBe(true)
  await button(wrapper, '保存').trigger('click')
  expect(apis.editThread).toHaveBeenCalledTimes(1)
  finish()
  await flushPromises()
})

test('archives and restores with explicit values; failed requests preserve the state', async () => {
  const wrapper = mountSidebar()
  vi.mocked(apis.editThread).mockRejectedValueOnce(rejectedEdit)
  await button(wrapper, 'アーカイブ').trigger('click')
  await flushPromises()
  expect(useThreadsStore().threadsMap.value.get(firstId)?.archived).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain(
    'アーカイブ状態の変更に失敗'
  )
  mockDetail({ ...thread(), archived: true })
  await button(wrapper, 'アーカイブ').trigger('click')
  await flushPromises()
  expect(apis.editThread).toHaveBeenLastCalledWith(firstId, { archived: true })
  expect(useThreadsStore().threadsMap.value.get(firstId)?.archived).toBe(true)
  mockDetail(thread())
  await button(wrapper, 'アーカイブ解除').trigger('click')
  await flushPromises()
  expect(apis.editThread).toHaveBeenLastCalledWith(firstId, { archived: false })
  expect(useThreadsStore().threadsMap.value.get(firstId)?.archived).toBe(false)
  expect(useThreadsStore().threadsMap.value.get(firstId)?.archived).toBe(false)
})

test('hides edit controls without the thread permission, regardless of EditChannel', () => {
  detail.value = { permissions: ['edit_channel'] }
  const wrapper = mountSidebar()
  expect(wrapper.text()).toContain('元の名前')
  expect(wrapper.find('button').exists()).toBe(false)
})

test.each(['success', 'failure'])(
  'a late %s after remount does not affect editing on the new thread',
  async result => {
    let finish!: () => void
    vi.mocked(apis.editThread).mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () =>
            result === 'success'
              ? resolve(response as never)
              : reject(rejectedEdit)
        })
    )
    const wrapper = mountSidebar()
    await beginEditing(wrapper, '元のスレッドの変更')
    await button(wrapper, '保存').trigger('click')
    wrapper.unmount()
    const next = mountSidebar(secondId)
    await beginEditing(next, '移動後の入力')
    if (result === 'success') mockDetail(thread(firstId, '元のスレッドの変更'))
    finish()
    await flushPromises()
    expect(next.get('textarea').element.value).toBe('移動後の入力')
    expect(button(next, '保存').element.disabled).toBe(false)
    expect(next.find('[role="alert"]').exists()).toBe(false)
    expect(useThreadsStore().threadsMap.value.get(firstId)?.name).toBe(
      result === 'success' ? '元のスレッドの変更' : '元の名前'
    )
    expect(useThreadsStore().threadsMap.value.get(secondId)?.name).toBe(
      '別の名前'
    )
  }
)

test('shares the save lock and ignores a read that started before the write', async () => {
  const stale = Promise.withResolvers<unknown>()
  vi.mocked(axios.request).mockReturnValueOnce(stale.promise as never)
  const store = useThreadsStore()
  const fetching = store.fetchThread(firstId, { force: true })
  const write = Promise.withResolvers<never>()
  vi.mocked(apis.editThread).mockReturnValueOnce(write.promise)
  const wrapper = mountSidebar()
  await beginEditing(wrapper, '最初の保存')
  await button(wrapper, '保存').trigger('click')
  wrapper.unmount()
  const next = mountSidebar()
  expect(button(next, 'アーカイブ').element.disabled).toBe(true)
  expect(await store.saveThread(firstId, { archived: true })).toBe('skipped')
  expect(apis.editThread).toHaveBeenCalledTimes(1)

  mockDetail(thread(firstId, '最初の保存'))
  write.resolve(response as never)
  await flushPromises()
  stale.resolve({ ...response, status: 200, data: thread() })
  await fetching
  await flushPromises()
  expect(next.text()).toContain('最初の保存')
  expect(button(next, 'アーカイブ').element.disabled).toBe(false)
})

test('disables editing when the parent is archived', () => {
  const parent = useChannelsStore().channelsMap.value.get('parent')
  if (!parent) throw new Error('Missing test parent')
  parent.archived = true
  const wrapper = mountSidebar()
  expect(
    wrapper.get<HTMLButtonElement>('[aria-label="スレッド名を変更"]').element
      .disabled
  ).toBe(true)
  expect(button(wrapper, 'アーカイブ').element.disabled).toBe(true)
  expect(wrapper.text()).toContain('親チャンネルがアーカイブされている')
})

test.each([{ name: '新しい名前' }, { archived: true }])(
  'keeps an earlier GET out of the cache and retries confirmation without resaving (%j)',
  async patch => {
    const stale = Promise.withResolvers<unknown>()
    vi.mocked(axios.request).mockReturnValueOnce(stale.promise as never)
    const store = useThreadsStore()
    const oldFetch = store.fetchThread(firstId, { force: true })
    const write = Promise.withResolvers<never>()
    vi.mocked(apis.editThread).mockReturnValueOnce(write.promise)
    const saving = store.saveThread(firstId, patch)
    stale.resolve(detailResponse(thread(firstId, '保存前の名前')))
    await oldFetch
    expect(store.threadsMap.value.get(firstId)?.name).toBe('元の名前')
    events.emit('THREAD_UPDATED', {
      id: firstId,
      parentChannelId: 'parent',
      parentMessageId: 'message'
    })
    expect(axios.request).toHaveBeenCalledTimes(1)
    write.resolve(response as never)
    expect(await saving).toBe('saved')
    await flushPromises()
    expect(store.threadConfirmations.value.get(firstId)).toEqual({
      outcome: 'saved',
      failed: true
    })
    expect(axios.request).toHaveBeenCalledTimes(2)
    expect(await store.saveThread(firstId, patch)).toBe('skipped')

    mockDetail({ ...thread(), ...patch })
    await store.confirmThread(firstId)
    expect(apis.editThread).toHaveBeenCalledTimes(1)
    expect(store.threadsMap.value.get(firstId)).toMatchObject(patch)
    expect(store.threadConfirmations.value.has(firstId)).toBe(false)
  }
)

test('a route can read before PATCH completes without publishing its snapshot', async () => {
  const store = useThreadsStore()
  const write = Promise.withResolvers<never>()
  vi.mocked(apis.editThread).mockReturnValueOnce(write.promise)
  const saving = store.saveThread(firstId, { archived: true })
  mockDetail(thread(firstId, '画面遷移時の応答'))
  expect(await store.fetchThread(firstId, { force: true })).toMatchObject({
    name: '画面遷移時の応答'
  })
  expect(store.threadsMap.value.get(firstId)?.name).toBe('元の名前')
  mockDetail({ ...thread(), archived: true })
  write.resolve(response as never)
  await saving
  await flushPromises()
  expect(store.threadsMap.value.get(firstId)?.archived).toBe(true)
})

test('coalesces updates received during the post-save confirmation', async () => {
  const first = Promise.withResolvers<unknown>()
  vi.mocked(axios.request).mockReturnValueOnce(first.promise as never)
  const store = useThreadsStore()
  await store.saveThread(firstId, { name: '自分の変更' })
  await flushPromises()
  events.emit('THREAD_UPDATED', {
    id: firstId,
    parentChannelId: 'parent',
    parentMessageId: 'message'
  })
  events.emit('THREAD_UPDATED', {
    id: firstId,
    parentChannelId: 'parent',
    parentMessageId: 'message'
  })
  expect(axios.request).toHaveBeenCalledTimes(1)

  mockDetail(thread(firstId, '後から受理された名前'))
  first.resolve(detailResponse(thread(firstId, '自分の変更')))
  await flushPromises()
  expect(axios.request).toHaveBeenCalledTimes(2)
  expect(store.threadsMap.value.get(firstId)?.name).toBe('後から受理された名前')
})

test('checks the current value after an uncertain write without sending a second PATCH', async () => {
  vi.mocked(apis.editThread).mockRejectedValueOnce(new Error('offline'))
  mockDetail({ ...thread(), archived: true })
  const store = useThreadsStore()
  expect(await store.saveThread(firstId, { archived: true })).toBe('unknown')
  await flushPromises()
  expect(apis.editThread).toHaveBeenCalledTimes(1)
  expect(store.threadsMap.value.get(firstId)?.archived).toBe(true)
  expect(store.threadConfirmations.value.has(firstId)).toBe(false)
})

test('refreshes a queued update even when PATCH is explicitly rejected', async () => {
  const store = useThreadsStore()
  const write = Promise.withResolvers<never>()
  vi.mocked(apis.editThread).mockReturnValueOnce(write.promise)
  const saving = store.saveThread(firstId, { name: '拒否された名前' })
  events.emit('THREAD_UPDATED', {
    id: firstId,
    parentChannelId: 'parent',
    parentMessageId: 'message'
  })
  mockDetail(thread(firstId, '別の端末で変更された名前'))
  write.reject(rejectedEdit)
  await expect(saving).rejects.toBe(rejectedEdit)
  await flushPromises()
  expect(axios.request).toHaveBeenCalledOnce()
  expect(store.threadsMap.value.get(firstId)?.name).toBe(
    '別の端末で変更された名前'
  )
})

test('does not resurrect a thread deleted while its save was pending', async () => {
  let finish!: () => void
  vi.mocked(apis.editThread).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve(response as never)
      })
  )
  const wrapper = mountSidebar()
  await button(wrapper, 'アーカイブ').trigger('click')
  events.emit('CHANNEL_DELETED', { id: firstId })
  finish()
  await flushPromises()
  expect(useThreadsStore().threadsMap.value.has(firstId)).toBe(false)
})
