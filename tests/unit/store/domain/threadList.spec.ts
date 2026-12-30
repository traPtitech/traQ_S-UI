import type { ThreadChannel } from '@traptitech/traq'

import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'

import type { WebSocketEvent } from '/@/lib/websocket/events'
import { useThreadListStore } from '/@/store/domain/threadList'

import { createThreadDetail } from '../../mocks/thread'

const { getThreads, getChannel } = vi.hoisted(() => ({
  getThreads: vi.fn(),
  getChannel: vi.fn()
}))
vi.mock('/@/lib/apis', () => ({ default: { getThreads, getChannel } }))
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

const thread = (id: number, parentChannelId = 'channel'): ThreadChannel => ({
  id: `thread-${id}`,
  parentChannelId,
  parentMessageId: `message-${id}`,
  archived: false,
  creatorId: 'creator',
  name: `Thread ${id}`
})
const firstPage = Array.from({ length: 100 }, (_, id) => thread(id))

const startList = () => {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const store = useThreadListStore(pinia)
  let stop = store.startSync('channel')
  const restart = (parentChannelId = 'channel') => {
    stop()
    stop = store.startSync(parentChannelId)
  }
  onTestFinished(() => stop())
  const listState = (id = 'channel') => store.getThreadList(id)
  return { restart, listState }
}

beforeEach(() => {
  getThreads.mockReset()
  getChannel.mockReset()
})

test('fetches the next page even when the first page has exactly 100 threads', async () => {
  const lastPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockReturnValueOnce(lastPage.promise)
  const { listState } = startList()
  await flushPromises()
  expect(listState()).toMatchObject({ threads: undefined, loading: true })
  expect(getThreads.mock.calls.map(call => call.slice(0, 5))).toEqual([
    ['channel', true, 100, 0, 'createdAt'],
    ['channel', true, 100, 100, 'createdAt']
  ])
  lastPage.resolve({ data: [] })
  await flushPromises()
  expect(listState().threads?.map(item => item.id)).toEqual(
    firstPage.map(item => item.id)
  )
  expect(listState().loading).toBe(false)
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
  expect(listState().threads?.map(item => item.id)).toEqual(
    Array.from({ length: 200 }, (_, id) => `thread-${id}`)
  )
  expect(listState().threads?.at(-1)?.archived).toBe(true)
})

test('restarts after a later page fails and keeps the last complete list on refresh failure', async () => {
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ data: [thread(0)] })
    .mockRejectedValueOnce(new Error('network'))
  const { listState, restart } = startList()
  await flushPromises()
  expect(listState()).toEqual({
    threads: undefined,
    loading: false,
    failed: true
  })
  restart()
  await flushPromises()
  expect(listState()).toEqual({
    threads: [thread(0)],
    loading: false,
    failed: false
  })
  restart()
  await flushPromises()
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
  const { restart, listState } = startList()
  const previousSignal = getThreads.mock.calls[0]?.[5].signal as AbortSignal
  restart('other-channel')
  await flushPromises()
  restart()
  expect(previousSignal.aborted).toBe(true)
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

test('applies changes received during pagination in order and preserves the creator', async () => {
  const last = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockReturnValueOnce(last.promise)
  const { listState } = startList()
  await flushPromises()
  getChannel.mockResolvedValue({
    data: createThreadDetail({
      ...thread(1),
      parentId: 'channel',
      name: 'updated'
    })
  })
  wsListener.emit('THREAD_UPDATED', { id: 'thread-1' })
  wsListener.emit('CHANNEL_DELETED', { id: 'thread-0' })
  last.resolve({ data: [] })
  await flushPromises()
  expect(listState().threads?.[0]).toEqual({ ...thread(1), name: 'updated' })
  expect(getThreads).toHaveBeenCalledTimes(2)
  expect(getChannel).toHaveBeenCalledExactlyOnceWith('thread-1')
})

test('prepends the new thread with its creator and keeps it first on refresh', async () => {
  getThreads.mockResolvedValue({ data: [thread(0)] })
  const { listState, restart } = startList()
  await flushPromises()

  const created = thread(1)
  getChannel.mockResolvedValue({
    data: createThreadDetail({ ...created, parentId: 'channel' })
  })
  wsListener.emit('THREAD_CREATED', { id: created.id })
  await flushPromises()

  expect(listState().threads).toEqual([created, thread(0)])
  expect(getThreads).toHaveBeenCalledTimes(1)

  getThreads.mockResolvedValueOnce({ data: [created, thread(0)] })
  restart()
  await flushPromises()

  expect(getThreads.mock.calls[1]?.[4]).toBe('createdAt')
  expect(listState().threads).toEqual([created, thread(0)])
})

test('ignores unrelated changes and late results from a previous session', async () => {
  getThreads.mockResolvedValue({ data: [thread(0)] })
  const { listState, restart } = startList()
  await flushPromises()
  getChannel.mockResolvedValueOnce({
    data: createThreadDetail({ ...thread(1), parentId: 'other' })
  })
  wsListener.emit('THREAD_CREATED', { id: 'thread-1' })
  wsListener.emit('THREAD_UPDATED', { id: 'thread-2' })
  await flushPromises()
  expect(getChannel).toHaveBeenCalledTimes(1)
  expect(listState().threads).toEqual([thread(0)])

  const late = Promise.withResolvers<unknown>()
  getChannel.mockReturnValueOnce(late.promise)
  wsListener.emit('THREAD_UPDATED', { id: 'thread-0' })
  await flushPromises()
  restart()
  late.resolve({
    data: createThreadDetail({
      ...thread(0),
      parentId: 'channel',
      archived: true
    })
  })
  await flushPromises()
  expect(listState().threads).toEqual([thread(0)])
})

test('retains the list on failure and continues processing subsequent changes', async () => {
  getThreads.mockResolvedValue({ data: [thread(0)] })
  const { listState } = startList()
  getChannel.mockRejectedValueOnce(new Error('offline'))
  wsListener.emit('THREAD_UPDATED', { id: 'thread-0' })
  await flushPromises()
  expect(listState()).toMatchObject({ failed: true, threads: [thread(0)] })
  wsListener.emit('CHANNEL_DELETED', { id: 'thread-0' })
  await flushPromises()
  expect(listState().threads).toEqual([])
})
