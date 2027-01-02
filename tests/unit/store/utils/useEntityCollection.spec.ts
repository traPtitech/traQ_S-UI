import { effectScope, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import type { Emitter } from 'mitt'
import { onTestFinished } from 'vitest'

import { wsListener } from '/@/lib/websocket'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'

vi.mock('/@/lib/websocket', async () => ({
  wsListener: (await import('mitt')).default()
}))

const events = wsListener as typeof wsListener &
  Emitter<Record<string, unknown>>

type Item = { id: string; name: string }
const old = { id: 'a', name: 'old' }
const updated = { ...old, name: 'new' }
const other = { id: 'b', name: 'other' }

const setup = () => {
  const scope = effectScope()
  onTestFinished(() => scope.stop())

  const entities = ref(new Map<string, Item>())
  const loadAll = vi.fn<() => Promise<Item[]>>()
  const loadOne = vi.fn<(id: string) => Promise<Item>>()
  const collection = scope.run(() =>
    useEntityCollection({ entities, loadAll, loadOne })
  )
  if (!collection) throw new Error('Missing collection')

  return { ...collection, loadAll, loadOne, entities }
}

it('applies a snapshot once with the last change for each key', async () => {
  const { ensure, upsert, remove, loadAll, entities } = setup()
  const snapshot = Promise.withResolvers<Item[]>()
  loadAll.mockReturnValueOnce(snapshot.promise)

  const initial = ensure()
  remove('a')
  upsert(updated)
  remove('b')
  upsert({ id: 'c', name: 'added' })
  snapshot.resolve([old, other])
  await initial

  expect(loadAll).toHaveBeenCalledOnce()
  expect([...entities.value.values()]).toEqual([
    updated,
    { id: 'c', name: 'added' }
  ])
})

it('uses the initial list before sending a request for one item', async () => {
  const { ensure, ensureOne, loadAll, loadOne } = setup()
  loadAll.mockResolvedValue([old])
  const item = ensureOne('a')
  await ensure()
  await expect(item).resolves.toEqual(old)
  expect(loadOne).not.toHaveBeenCalled()
})

it('falls back to one item after the first list request fails', async () => {
  const { ensure, ensureOne, loadAll, loadOne } = setup()
  loadAll.mockRejectedValue(new Error('offline'))
  loadOne.mockResolvedValue(updated)

  const item = ensureOne('a')
  await expect(ensure()).rejects.toThrow('offline')
  await expect(item).resolves.toEqual(updated)
  expect(loadOne).toHaveBeenCalledOnce()
})

it('does not restore a deleted item from an outstanding request', async () => {
  const { onChanged, remove, loadOne, entities } = setup()
  const request = Promise.withResolvers<Item>()
  loadOne.mockReturnValueOnce(request.promise)
  onChanged('a')
  remove('a')
  request.resolve(old)
  await flushPromises()

  expect(entities.value.has('a')).toBe(false)
})

it('does not reuse a request from a previous login, even with the same ID', async () => {
  const { onChanged, loadOne, entities } = setup()
  const request = Promise.withResolvers<Item>()
  loadOne.mockReturnValueOnce(request.promise).mockResolvedValueOnce(updated)

  onChanged('a')
  events.emit('reset', undefined)
  onChanged('a')
  await flushPromises()
  request.resolve(old)
  await flushPromises()

  expect(loadOne).toHaveBeenCalledTimes(2)
  expect(entities.value.get('a')).toEqual(updated)
})

it('fetches a new version when an update arrives during a lookup', async () => {
  const { onChanged, loadOne, entities } = setup()
  const request = Promise.withResolvers<Item>()
  loadOne.mockReturnValueOnce(request.promise).mockResolvedValueOnce(updated)

  onChanged('a')
  onChanged('a')
  await flushPromises()
  request.resolve(old)
  await flushPromises()

  expect(entities.value.get('a')).toEqual(updated)
})

it('shares a fallback lookup and cancels lookups deleted during the initial load', async () => {
  const { ensure, ensureOne, remove, loadAll, loadOne } = setup()
  loadAll.mockResolvedValue([])
  loadOne.mockResolvedValue(updated)

  const first = ensureOne('a')
  const second = ensureOne('a')
  const removed = ensureOne('b')
  remove('b')
  await ensure()

  expect(await Promise.all([first, second, removed])).toEqual([
    updated,
    updated,
    undefined
  ])
  expect(loadOne).toHaveBeenCalledOnce()
})

it.each([true, false])(
  'forwards the new lookup to waiting callers and preserves cached data on failure (success: %s)',
  async succeeds => {
    const { refreshOne, onChanged, loadOne, entities, upsert } = setup()
    upsert(old)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    const stale = Promise.withResolvers<Item>()
    loadOne.mockReturnValueOnce(stale.promise)
    const error = new Error('offline')
    if (succeeds) loadOne.mockResolvedValueOnce(updated)
    else loadOne.mockRejectedValueOnce(error)

    const caller = refreshOne('a')
    onChanged('a')
    if (succeeds) await expect(caller).resolves.toEqual(updated)
    else await expect(caller).rejects.toBe(error)

    stale.reject(new Error('stale'))
    await flushPromises()
    expect(entities.value.get('a')).toEqual(succeeds ? updated : old)
    expect(log).toHaveBeenCalledTimes(succeeds ? 0 : 1)
  }
)

it.each(['remove', 'reset'] as const)(
  'ignores a late failure after %s without disrupting a new lookup',
  async action => {
    const { refreshOne, remove, loadOne, entities } = setup()
    const stale = Promise.withResolvers<Item>()
    const next = Promise.withResolvers<Item>()
    loadOne.mockReturnValueOnce(stale.promise).mockReturnValueOnce(next.promise)
    const previous = refreshOne('a')
    if (action === 'remove') remove('a')
    else events.emit('reset', undefined)
    const current = refreshOne('a')
    stale.reject(new Error('no longer available'))
    await expect(previous).resolves.toBeUndefined()
    const shared = refreshOne('a')
    next.resolve(updated)
    expect(await Promise.all([current, shared])).toEqual([updated, updated])
    expect(entities.value.get('a')).toEqual(updated)
    expect(loadOne).toHaveBeenCalledTimes(2)
  }
)

it('preserves the cache on a shared detail failure and releases the failed request', async () => {
  const { loadOne, refreshOne, entities, upsert } = setup()
  upsert(old)
  loadOne
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(updated)
  const results = await Promise.allSettled([refreshOne('a'), refreshOne('a')])
  expect(results.map(r => r.status)).toEqual(['rejected', 'rejected'])
  expect(entities.value.get('a')).toEqual(old)
  await expect(refreshOne('a')).resolves.toEqual(updated)
  expect(loadOne).toHaveBeenCalledTimes(2)
})

it.each([true, false])(
  'keeps a newer list over an earlier detail (detail first: %s)',
  async detailFirst => {
    const { ensure, refreshOne, entities, loadAll, loadOne } = setup()
    const detail = Promise.withResolvers<Item>()
    const list = Promise.withResolvers<Item[]>()
    loadAll.mockReturnValueOnce(list.promise)
    loadOne.mockReturnValueOnce(detail.promise).mockResolvedValueOnce(updated)

    const lookup = refreshOne('a')
    const loading = ensure()
    if (detailFirst) {
      detail.resolve(old)
      await lookup
    }
    list.resolve([updated])
    await loading
    detail.resolve(old)
    await expect(lookup).resolves.toEqual(detailFirst ? old : updated)
    expect(entities.value.get('a')).toEqual(updated)
  }
)

it.each([true, false])(
  'recovers a change missed by an overlapping list (failure first: %s)',
  async failureFirst => {
    const { ensure, onChanged, entities, loadAll, loadOne } = setup()
    const detail = Promise.withResolvers<Item>()
    const list = Promise.withResolvers<Item[]>()
    loadAll.mockReturnValueOnce(list.promise).mockResolvedValueOnce([updated])
    loadOne.mockReturnValueOnce(detail.promise)
    const loading = ensure()
    onChanged('a')
    if (failureFirst) {
      detail.reject(new Error('offline'))
      await flushPromises()
    }
    list.resolve([old])
    await loading
    if (!failureFirst) detail.reject(new Error('offline'))
    await flushPromises()
    expect(entities.value.get('a')).toEqual(updated)
    expect(loadAll).toHaveBeenCalledTimes(2)
  }
)
