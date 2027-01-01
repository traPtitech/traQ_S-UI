import { computed } from 'vue'

import { flushPromises } from '@vue/test-utils'

import { createKeyedRequests } from '/@/lib/basic/keyedRequests'

type Item = { id: string; name: string }
const old = { id: 'a', name: 'old' }
const updated = { ...old, name: 'new' }

it('tracks a key until its latest request settles or is invalidated', async () => {
  const first = Promise.withResolvers<number>()
  const latest = Promise.withResolvers<number>()
  const load = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(latest.promise)
  const requests = createKeyedRequests({ load })
  const pending = computed(() => requests.has('a'))
  expect(pending.value).toBe(false)

  const result = requests.get('a')
  expect(pending.value).toBe(true)
  const replacement = requests.refresh('a')
  first.resolve(1)
  await flushPromises()
  expect(pending.value).toBe(true)

  requests.invalidate('a')
  expect(pending.value).toBe(false)
  await expect(Promise.all([result, replacement])).resolves.toEqual([
    undefined,
    undefined
  ])
  latest.resolve(2)

  load.mockRejectedValueOnce(new Error('offline'))
  const failed = requests.get('a')
  expect(pending.value).toBe(true)
  await expect(failed).rejects.toThrow('offline')
  expect(pending.value).toBe(false)
})

describe.each([true, false])(
  'detail replacement (latest request succeeds: %s)',
  latestSucceeds => {
    it.each([
      { olderFirst: true, fails: false },
      { olderFirst: false, fails: false },
      { olderFirst: true, fails: true },
      { olderFirst: false, fails: true }
    ])(
      'shares the latest outcome with the original caller (older first: $olderFirst, stale failure: $fails)',
      async ({ olderFirst, fails }) => {
        const loadOne = vi.fn<(key: string) => Promise<Item>>()
        const onSuccess = vi.fn()
        const requests = createKeyedRequests({ load: loadOne, onSuccess })

        const older = Promise.withResolvers<Item>()
        const latest = Promise.withResolvers<Item>()
        loadOne
          .mockReturnValueOnce(older.promise)
          .mockReturnValueOnce(latest.promise)

        const success = vi.fn()
        const failure = vi.fn()
        const result = requests.get('a').then(success, failure)
        const replacement = requests.refresh('a').then(success, failure)
        const finishOlder = () =>
          fails ? older.reject(new Error('stale')) : older.resolve(old)

        if (olderFirst) {
          finishOlder()
          await flushPromises()
          expect(success).not.toHaveBeenCalled()
          expect(failure).not.toHaveBeenCalled()
          expect(onSuccess).not.toHaveBeenCalled()
        }

        const error = new Error('latest')
        if (latestSucceeds) latest.resolve(updated)
        else latest.reject(error)

        await flushPromises()
        if (!olderFirst) finishOlder()
        await Promise.all([result, replacement])
        await flushPromises()

        if (latestSucceeds) {
          expect(success).toHaveBeenCalledTimes(2)
          expect(success).toHaveBeenCalledWith(updated)
          expect(failure).not.toHaveBeenCalled()
          expect(onSuccess).toHaveBeenCalledExactlyOnceWith(updated, 'a')
        } else {
          expect(failure).toHaveBeenCalledTimes(2)
          expect(failure).toHaveBeenCalledWith(error)
          expect(success).not.toHaveBeenCalled()
          expect(onSuccess).not.toHaveBeenCalled()
        }

        expect(loadOne).toHaveBeenCalledTimes(2)
      }
    )
  }
)

it('shares only the same key and clears outstanding callers immediately', async () => {
  const stale = Promise.withResolvers<number>()
  const load = vi
    .fn<(key: string) => Promise<number>>()
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(2)
  const applied = vi.fn()
  const requests = createKeyedRequests({ load, onSuccess: applied })
  const first = requests.get('a')
  expect(requests.get('a')).toBe(first)
  await expect(requests.get('b')).resolves.toBe(2)
  requests.clear()
  await expect(first).resolves.toBeUndefined()
  stale.resolve(1)
  await flushPromises()
  expect(applied).toHaveBeenCalledExactlyOnceWith(2, 'b')
})
