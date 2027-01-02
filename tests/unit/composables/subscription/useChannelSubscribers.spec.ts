import { reactive } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { AxiosResponse } from 'axios'
import { AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'

import useChannelSubscribers from '/@/composables/subscription/useChannelSubscribers'
import apis from '/@/lib/apis'
import { rootChannelId } from '/@/lib/channelTree'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'

vi.mock('/@/lib/apis', () => ({
  default: {
    getChannelSubscribers: vi.fn(),
    editChannelSubscribers: vi.fn(),
    getChannel: vi.fn(),
    getChannels: vi.fn(),
    getUserDMChannel: vi.fn()
  }
}))
const wsListener = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')
  return mitt<{
    CHANNEL_SUBSCRIBERS_CHANGED: { id: string }
  }>()
})
vi.mock('/@/lib/websocket', () => ({ wsListener }))

const parentId = 'parent'
const threadId = 'thread'
const channel = {
  id: parentId,
  name: 'parent',
  parentId: rootChannelId,
  archived: false,
  force: false,
  topic: '',
  children: []
}

const getSubscribers = vi.mocked(apis.getChannelSubscribers)
const response = (userIds: string[]): AxiosResponse<string[]> => ({
  data: userIds,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: { headers: new AxiosHeaders() }
})

const setForced = (force: boolean) => {
  useChannelsStore().channelsMap.value.set(parentId, { ...channel, force })
}

const mountSubscribers = (channelId = parentId) => {
  const props = reactive({ channelId })
  let state!: ReturnType<typeof useChannelSubscribers>
  const wrapper = mount({
    setup() {
      state = useChannelSubscribers(props)
      return () => null
    }
  })
  return { ...state, unmount: () => wrapper.unmount() }
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  const pinia = createPinia()
  setActivePinia(pinia)
  useChannelsStore(pinia)
  useThreadsStore(pinia)
  getSubscribers.mockReset()
})

it('loads subscribers when forced notifications are disabled in the same channel', async () => {
  setForced(true)
  const { subscribers, reload, loadFailed } = mountSubscribers()
  await reload()
  expect(getSubscribers).not.toHaveBeenCalled()

  getSubscribers.mockResolvedValueOnce(response(['member']))
  setForced(false)
  await flushPromises()
  expect(getSubscribers).toHaveBeenCalledExactlyOnceWith(parentId)
  expect(subscribers.value).toEqual(new Set(['member']))
  expect(loadFailed.value).toBe(false)
})

it('discards a request from before forced notifications were enabled', async () => {
  setForced(false)
  const old = Promise.withResolvers<AxiosResponse<string[]>>()
  getSubscribers.mockReturnValueOnce(old.promise)
  const { subscribers, loading } = mountSubscribers()

  setForced(true)
  await flushPromises()
  expect(loading.value).toBe(false)

  getSubscribers.mockResolvedValueOnce(response(['new']))
  setForced(false)
  await flushPromises()
  old.resolve(response(['old']))
  await flushPromises()

  expect(getSubscribers).toHaveBeenCalledTimes(2)
  expect(subscribers.value).toEqual(new Set(['new']))
})

it('still reloads thread subscribers when the parent becomes forced', async () => {
  setForced(false)
  useThreadsStore().setThread({
    ...channel,
    id: threadId,
    parentId,
    creatorId: 'creator',
    parentMessageId: 'message'
  })
  getSubscribers
    .mockResolvedValueOnce(response([]))
    .mockResolvedValueOnce(response(['inherited']))
  const { subscribers } = mountSubscribers(threadId)
  await flushPromises()

  setForced(true)
  await flushPromises()
  expect(getSubscribers.mock.calls).toEqual([[threadId], [threadId]])
  expect(subscribers.value).toEqual(new Set(['inherited']))
})

it('shares the post-save refresh and discards a pending pre-save response', async () => {
  setForced(false)
  const stale = Promise.withResolvers<AxiosResponse<string[]>>()
  getSubscribers
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(response(['new']))
  const sidebar = mountSubscribers()
  const modal = mountSubscribers()
  expect(getSubscribers).toHaveBeenCalledTimes(1)
  expect(modal.loading.value).toBe(true)

  await modal.save('new', true)
  stale.resolve(response([]))
  await flushPromises()

  expect(getSubscribers).toHaveBeenCalledTimes(2)
  expect(sidebar.subscribers.value).toEqual(new Set(['new']))
  expect(modal.subscribers.value).toBe(sidebar.subscribers.value)
  expect(sidebar.loading.value).toBe(false)
})

it('coalesces changes separately for each in-flight read', async () => {
  setForced(false)
  const first = Promise.withResolvers<AxiosResponse<string[]>>()
  const second = Promise.withResolvers<AxiosResponse<string[]>>()
  getSubscribers
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValueOnce(response(['latest']))
  const state = mountSubscribers()

  wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
  wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
  expect(getSubscribers).toHaveBeenCalledTimes(1)

  first.resolve(response([]))
  await flushPromises()
  expect(state.loading.value).toBe(true)

  wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
  wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
  expect(getSubscribers).toHaveBeenCalledTimes(2)

  second.resolve(response(['old']))
  await flushPromises()

  expect(getSubscribers).toHaveBeenCalledTimes(3)
  expect(state.subscribers.value).toEqual(new Set(['latest']))
  expect(state.loading.value).toBe(false)
})

it.each([true, false])(
  'retries failed reads only when invalidated (dirty: %s)',
  async dirty => {
    setForced(false)
    const error = vi.spyOn(console, 'error').mockReturnValue(undefined)
    onTestFinished(() => error.mockRestore())
    getSubscribers
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response(['new']))

    const state = mountSubscribers()
    if (dirty) wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
    await flushPromises()

    expect(getSubscribers).toHaveBeenCalledTimes(dirty ? 2 : 1)
    expect(state.loadFailed.value).toBe(!dirty)
    expect(state.loading.value).toBe(false)
    if (dirty) expect(state.subscribers.value).toEqual(new Set(['new']))
  }
)

it.each(['forced', 'disposed'])(
  'cancels queued refreshes when %s',
  async mode => {
    setForced(false)
    const pending = Promise.withResolvers<AxiosResponse<string[]>>()
    getSubscribers
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(response(['new']))
    const state = mountSubscribers()

    wsListener.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: parentId })
    if (mode === 'disposed') state.unmount()
    else setForced(true)
    await flushPromises()

    pending.resolve(response(['old']))
    await flushPromises()

    expect(getSubscribers).toHaveBeenCalledTimes(1)
    if (mode === 'forced') {
      expect(state.subscribers.value).toBeUndefined()
      expect(state.loading.value).toBe(false)
      expect(state.loadFailed.value).toBe(false)

      setForced(false)
      await flushPromises()
      expect(getSubscribers).toHaveBeenCalledTimes(2)
      expect(state.subscribers.value).toEqual(new Set(['new']))
    }
  }
)
