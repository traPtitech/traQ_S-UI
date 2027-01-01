import { effectScope, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import type { Emitter } from 'mitt'
import { onTestFinished } from 'vitest'

import { wsListener } from '/@/lib/websocket'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'

vi.mock('/@/lib/websocket', async () => ({
  wsListener: (await import('mitt')).default()
}))

const events = wsListener as typeof wsListener &
  Emitter<Record<string, unknown>>

const setup = () => {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const fetched = ref(false)
  const load = vi.fn<() => Promise<number>>()
  const apply = vi.fn()
  const clear = vi.fn()
  const fetch = scope.run(() =>
    useSyncedSnapshot({
      fetched,
      load,
      apply,
      clear,
      changes: ['CHANNEL_DELETED'],
      refreshOn: ['CHANNEL_SUBSCRIBERS_CHANGED']
    })
  )
  if (!fetch) throw new Error('Missing snapshot')

  return { fetch, fetched, load, apply, clear }
}

it('only refreshes requested data and coalesces ready signals during a load', async () => {
  const { fetch, load, apply } = setup()
  events.emit('ready', undefined)
  expect(load).not.toHaveBeenCalled()

  const initial = Promise.withResolvers<number>()
  load.mockReturnValueOnce(initial.promise).mockResolvedValue(2)
  const pending = fetch()
  void fetch()
  events.emit('ready', undefined)
  events.emit('ready', undefined)
  expect(load).toHaveBeenCalledOnce()

  initial.resolve(1)
  await pending
  expect(load).toHaveBeenCalledTimes(2)
  expect(apply.mock.calls).toEqual([[1], [2]])
  await fetch()
  expect(load).toHaveBeenCalledTimes(2)
})

it('discards a stale first page if deletion arrives before the initial response', async () => {
  const { fetch, load, apply } = setup()
  load.mockResolvedValueOnce(1).mockResolvedValueOnce(2)

  const pending = fetch()
  events.emit('CHANNEL_DELETED', { id: 'a' })
  await pending

  expect(apply.mock.calls).toEqual([[2]])
})

it('keeps a newer live update when an old snapshot arrives', async () => {
  const { fetch, load, apply } = setup()
  load
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(2)
  await fetch()
  apply.mockClear()
  const pending = fetch({ ignoreCache: true })
  events.emit('CHANNEL_DELETED', { id: 'a' })
  await pending
  expect(apply.mock.calls).toEqual([[2]])
})

it('coalesces invalidations without starting a second load for the triggering event', async () => {
  const { fetch, load, apply } = setup()
  load
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(2)
  await fetch()
  apply.mockClear()

  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(3)
  expect(apply.mock.calls).toEqual([[2]])
})

it('isolates a new login from outstanding requests and queued refreshes', async () => {
  const { fetch, load, apply, clear, fetched } = setup()
  const initial = Promise.withResolvers<number>()
  load.mockReturnValueOnce(initial.promise).mockResolvedValueOnce(2)
  const previous = fetch()
  events.emit('ready', undefined)
  events.emit('reset', undefined)
  expect(clear).toHaveBeenCalledOnce()
  expect(fetched.value).toBe(false)

  await fetch()
  initial.resolve(1)
  await previous
  expect(apply.mock.calls).toEqual([[2]])
  expect(fetched.value).toBe(true)
})

it('retries a failed initial fetch once the connection is ready', async () => {
  const { fetch, load, apply } = setup()
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(2)
  await expect(fetch()).rejects.toThrow('offline')
  events.emit('ready', undefined)
  await flushPromises()
  expect(apply).toHaveBeenCalledWith(2)
})
