import type { ThreadChannel } from '@traptitech/traq'

import { effectScope, nextTick, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'

import useChannelThreadList from '/@/components/Main/MainView/ChannelView/ChannelSidebar/useChannelThreadList'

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

const startList = () => {
  const channelId = ref('channel')
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const list = scope.run(() => useChannelThreadList(channelId))
  if (!list) throw new Error('Could not start the thread list')
  return { channelId, ...list }
}

beforeEach(() => getThreads.mockReset())

test('fetches the next page even when the first page has exactly 100 threads', async () => {
  const lastPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockReturnValueOnce(lastPage.promise)
  const { threadListState, refresh } = startList()
  await flushPromises()
  await refresh()
  expect(threadListState).toMatchObject({ threads: undefined, loading: true })
  expect(getThreads.mock.calls.map(call => call.slice(0, 5))).toEqual([
    ['channel', true, 100, 0, '-createdAt'],
    ['channel', true, 100, 100, '-createdAt']
  ])
  lastPage.resolve({ data: [] })
  await flushPromises()
  expect(threadListState.threads?.map(item => item.id)).toEqual(
    firstPage.map(item => item.id)
  )
  expect(threadListState.loading).toBe(false)
})

test('advances by the raw page length even after removing duplicates', async () => {
  const secondPage = Array.from({ length: 100 }, (_, id) => thread(99 + id))
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockResolvedValueOnce({ data: secondPage })
    .mockResolvedValueOnce({ data: [{ ...thread(199), archived: true }] })
  const { threadListState } = startList()
  await flushPromises()
  expect(getThreads.mock.calls.map(call => call[3])).toEqual([0, 100, 200])
  expect(threadListState.threads?.map(item => item.id)).toEqual(
    Array.from({ length: 200 }, (_, id) => `thread-${id}`)
  )
  expect(threadListState.threads?.at(-1)?.archived).toBe(true)
})

test('restarts after a later page fails and keeps the last complete list on refresh failure', async () => {
  getThreads
    .mockResolvedValueOnce({ data: firstPage })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ data: [thread(0)] })
    .mockRejectedValueOnce(new Error('network'))
  const { threadListState, refresh } = startList()
  await flushPromises()
  expect(threadListState).toEqual({
    threads: undefined,
    loading: false,
    failed: true
  })
  await refresh()
  expect(threadListState).toEqual({
    threads: [thread(0)],
    loading: false,
    failed: false
  })
  await refresh()
  expect(threadListState).toEqual({
    threads: [thread(0)],
    loading: false,
    failed: true
  })
  expect(getThreads.mock.calls.map(call => call[3])).toEqual([0, 100, 0, 0])
})

test('discards a late page from the previous channel after switching', async () => {
  const previousPage = Promise.withResolvers<{ data: ThreadChannel[] }>()
  getThreads
    .mockReturnValueOnce(previousPage.promise)
    .mockResolvedValueOnce({ data: [thread(1, 'other-channel')] })
  const { channelId, threadListState } = startList()
  const previousSignal = getThreads.mock.calls[0]?.[5].signal as AbortSignal
  channelId.value = 'other-channel'
  await nextTick()
  expect(previousSignal.aborted).toBe(true)
  previousPage.resolve({ data: firstPage })
  await flushPromises()
  expect(getThreads).toHaveBeenCalledTimes(2)
  expect(threadListState).toEqual({
    threads: [thread(1, 'other-channel')],
    loading: false,
    failed: false
  })
})
