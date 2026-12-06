import type { ThreadChannel } from '@traptitech/traq'

import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'

import { useChannelThreadListsStore } from '/@/store/entities/channelThreadLists'

const { getThreads } = vi.hoisted(() => ({ getThreads: vi.fn() }))
vi.mock('/@/lib/apis', () => ({ default: { getThreads } }))

const thread = (id: number, parentChannelId = 'channel'): ThreadChannel => ({
  id: `thread-${id}`,
  parentChannelId,
  parentMessageId: `message-${id}`,
  archived: false,
  creatorId: 'creator',
  name: `Thread ${id}`
})
const firstPage = Array.from({ length: 100 }, (_, id) => thread(id))

const startList = (visible = false) => {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const store = useChannelThreadListsStore(pinia)
  const stop = store.startSync('channel', visible)
  const listState = (id = 'channel') =>
    store.listStatesByParentChannelId.value.get(id)
  return { store, stop, listState }
}

beforeEach(() => getThreads.mockReset())
afterEach(() => vi.useRealTimers())

test('fetches the next page even when the first page has exactly 100 threads', async () => {
  const lastPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockReturnValueOnce(lastPage.promise)
  const { listState, store } = startList()
  await flushPromises()
  await store.refresh('channel')
  expect(listState()).toMatchObject({ threads: undefined, loading: true })
  expect(getThreads.mock.calls.map(call => call.slice(0, 5))).toEqual([
    ['channel', true, 100, 0, '-createdAt'],
    ['channel', true, 100, 100, '-createdAt']
  ])
  lastPage.resolve({ data: [] })
  await flushPromises()
  expect(listState()?.threads?.map(item => item.id)).toEqual(
    firstPage.map(item => item.id)
  )
  expect(listState()?.loading).toBe(false)
})

test('advances by the raw page length even after removing duplicates', async () => {
  const secondPage = Array.from({ length: 100 }, (_, id) => thread(99 + id))
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockResolvedValueOnce({ data: secondPage })
    .mockResolvedValueOnce({ data: [{ ...thread(199), archived: true }] })
  const { listState } = startList()
  await flushPromises()
  expect(getThreads.mock.calls.map(call => call[3])).toEqual([0, 100, 200])
  expect(listState()?.threads?.map(item => item.id)).toEqual(
    Array.from({ length: 200 }, (_, id) => `thread-${id}`)
  )
  expect(listState()?.threads?.at(-1)?.archived).toBe(true)
})

test('restarts after a later page fails and keeps the last complete list on refresh failure', async () => {
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ data: [thread(0)] })
    .mockRejectedValueOnce(new Error('network'))
  const { listState, store } = startList()
  await flushPromises()
  expect(listState()).toEqual({
    threads: undefined,
    loading: false,
    failed: true
  })
  await store.refresh('channel')
  expect(listState()).toEqual({
    threads: [thread(0)],
    loading: false,
    failed: false
  })
  await store.refresh('channel')
  expect(listState()).toEqual({
    threads: [thread(0)],
    loading: false,
    failed: true
  })
  expect(getThreads.mock.calls.map(call => call[3])).toEqual([0, 100, 0, 0])
})

test('ignores a cancelled request and its cleanup after returning to the same channel', async () => {
  const previousPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  const latestPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockReturnValueOnce(previousPage.promise)
    .mockResolvedValueOnce({ data: [thread(1, 'other-channel')] })
    .mockReturnValueOnce(latestPage.promise)
  const { store, stop, listState } = startList()
  const previousSignal = getThreads.mock.calls[0]?.[5].signal as AbortSignal
  store.startSync('other-channel', false)
  await flushPromises()
  store.startSync('channel', true)
  expect(previousSignal.aborted).toBe(true)
  stop()
  previousPage.resolve({ data: firstPage })
  await flushPromises()
  expect(listState()).toMatchObject({ threads: undefined, loading: true })
  expect(listState('other-channel')?.threads).toEqual([
    thread(1, 'other-channel')
  ])
  latestPage.resolve({ data: [thread(2)] })
  await flushPromises()
  expect(getThreads).toHaveBeenCalledTimes(3)
  expect(listState()).toEqual({
    threads: [thread(2)],
    loading: false,
    failed: false
  })
})

test('batches notifications from the first one and skips unrelated updates while idle', async () => {
  vi.useFakeTimers()
  getThreads.mockResolvedValue({ data: [thread(0)] })
  const { store } = startList(true)
  await flushPromises()
  store.scheduleRefresh('channel', { updatedThreadId: 'unrelated-thread' })
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(1)

  store.scheduleRefresh('channel')
  await vi.advanceTimersByTimeAsync(60)
  store.scheduleRefresh('channel', { updatedThreadId: 'thread-0' })
  expect(getThreads).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(40)
  expect(getThreads).toHaveBeenCalledTimes(2)
})

test.each(['initial fetch', 'refresh after creation'])(
  'recovers on an unknown thread update after a failed %s',
  async failedRequest => {
    vi.useFakeTimers()
    const renamed = { ...thread(1), name: 'Updated title' }
    if (failedRequest === 'refresh after creation') {
      getThreads.mockResolvedValueOnce({ data: [] })
    }
    getThreads
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ data: [renamed] })
    const { store, listState } = startList(true)
    await flushPromises()
    if (failedRequest === 'refresh after creation') {
      store.scheduleRefresh('channel')
      await vi.advanceTimersToNextTimerAsync()
    }
    expect(listState()?.failed).toBe(true)
    getThreads.mockClear()
    await vi.runAllTimersAsync()
    expect(getThreads).not.toHaveBeenCalled()

    store.scheduleRefresh('channel', { updatedThreadId: renamed.id })
    store.scheduleRefresh('channel', { updatedThreadId: renamed.id })
    await vi.runAllTimersAsync()
    expect(getThreads).toHaveBeenCalledTimes(1)
    expect(listState()).toEqual({
      threads: [renamed],
      loading: false,
      failed: false
    })

    store.scheduleRefresh('channel', { updatedThreadId: 'unrelated-thread' })
    await vi.runAllTimersAsync()
    expect(getThreads).toHaveBeenCalledTimes(1)
  }
)

test('refreshes once after creations during a hidden prefetch', async () => {
  vi.useFakeTimers()
  const prefetch = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockReturnValueOnce(prefetch.promise)
    .mockResolvedValue({ data: [thread(1)] })
  const { store, listState } = startList(false)
  store.scheduleRefresh('channel')
  store.scheduleRefresh('channel')
  store.handleListVisibilityChange('channel', true)
  expect(getThreads).toHaveBeenCalledTimes(1)

  prefetch.resolve({ data: [] })
  await flushPromises()
  await vi.runAllTimersAsync()
  expect(getThreads).toHaveBeenCalledTimes(2)
  expect(listState()?.threads).toEqual([thread(1)])
})

test('refreshes once after updates to an unknown thread while fetching pages', async () => {
  vi.useFakeTimers()
  const lastPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  const lastThread = thread(100)
  const renamed = { ...lastThread, name: 'Updated title' }
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockReturnValueOnce(lastPage.promise)
    .mockResolvedValueOnce({ data: firstPage })
    .mockResolvedValueOnce({ data: [renamed] })

  const { store, listState } = startList(true)
  await flushPromises()
  store.scheduleRefresh('channel', { updatedThreadId: lastThread.id })
  store.scheduleRefresh('channel', { updatedThreadId: lastThread.id })
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(2)

  lastPage.resolve({ data: [lastThread] })
  await flushPromises()
  await vi.runAllTimersAsync()
  expect(getThreads.mock.calls.map(call => call[3])).toEqual([0, 100, 0, 100])
  expect(listState()?.threads).toEqual([...firstPage, renamed])
})

test('defers a scheduled refresh when the tab closes', async () => {
  vi.useFakeTimers()
  getThreads.mockResolvedValue({ data: [thread(0)] })
  const { store } = startList(true)
  await flushPromises()
  store.scheduleRefresh('channel')
  store.handleListVisibilityChange('channel', false)
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(1)

  store.handleListVisibilityChange('channel', true)
  await vi.advanceTimersByTimeAsync(100)
  expect(getThreads).toHaveBeenCalledTimes(2)
})
