import { effectScope } from 'vue'

import { flushPromises } from '@vue/test-utils'
import type { Emitter } from 'mitt'
import { onTestFinished } from 'vitest'

import { wsListener } from '/@/lib/websocket'
import { useResource } from '/@/store/utils/resource/useResource'
import { useStartupTasks } from '/@/views/composables/useStartupTasks'

vi.mock('/@/lib/websocket', async () => ({
  wsListener: (await import('mitt')).default()
}))

const events = wsListener as typeof wsListener &
  Emitter<Record<string, unknown>>

const setup = ({ syncOnReady = true } = {}) => {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const load = vi.fn<() => Promise<number>>()
  const apply = vi.fn()
  const clear = vi.fn()
  const resource = scope.run(() =>
    useResource({
      load,
      apply: value => apply(value),
      clear,
      syncOnReady,
      refreshOn: ['CHANNEL_SUBSCRIBERS_CHANGED']
    })
  )
  if (!resource) throw new Error('Missing resource')

  return { ...resource, load, apply, clear, stop: () => scope.stop() }
}

it('only refreshes requested data and coalesces ready signals during a load', async () => {
  const { ensure, load, apply } = setup()
  events.emit('ready', undefined)
  expect(load).not.toHaveBeenCalled()

  const initial = Promise.withResolvers<number>()
  load.mockReturnValueOnce(initial.promise).mockResolvedValue(2)
  const pending = ensure()
  void ensure()
  events.emit('ready', undefined)
  events.emit('ready', undefined)
  expect(load).toHaveBeenCalledOnce()

  initial.resolve(1)
  await pending
  expect(load).toHaveBeenCalledTimes(2)
  expect(apply.mock.calls).toEqual([[1], [2]])
  await ensure()
  expect(load).toHaveBeenCalledTimes(2)
})

it('keeps change and reset listeners active when ready sync is disabled', async () => {
  const { ensure, load, clear, available, waitForCurrentSync, stop } = setup({
    syncOnReady: false
  })
  load.mockResolvedValue(1)
  await ensure()

  events.emit('ready', undefined)
  expect(load).toHaveBeenCalledOnce()

  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  await waitForCurrentSync()
  expect(load).toHaveBeenCalledTimes(2)

  events.emit('reset', undefined)
  expect(available.value).toBe(false)
  expect(clear).toHaveBeenCalledOnce()

  await ensure()
  stop()
  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  events.emit('reset', undefined)
  expect(load).toHaveBeenCalledTimes(3)
  expect(clear).toHaveBeenCalledOnce()
})

it('accepts a complete socket update immediately and ignores an older HTTP response', async () => {
  const { ensure, replace, available, load, apply } = setup()
  load.mockResolvedValueOnce(1)
  const pending = ensure()

  replace(2)
  expect(available.value).toBe(true)
  await pending
  expect(apply.mock.calls).toEqual([[2]])
  expect(load).toHaveBeenCalledOnce()
})

it('coalesces invalidations without starting a second load for the triggering event', async () => {
  const { ensure, load, apply } = setup()
  load
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(2)
  await ensure()
  apply.mockClear()

  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(3)
  expect(apply.mock.calls).toEqual([[2]])
})

it('isolates a new login from outstanding requests and queued refreshes', async () => {
  const { ensure, load, apply, clear, available } = setup()
  const initial = Promise.withResolvers<number>()
  load.mockReturnValueOnce(initial.promise).mockResolvedValueOnce(2)
  const previous = ensure()
  events.emit('ready', undefined)
  events.emit('reset', undefined)
  expect(clear).toHaveBeenCalledOnce()
  expect(available.value).toBe(false)

  await ensure()
  initial.resolve(1)
  await previous
  expect(apply.mock.calls).toEqual([[2]])
  expect(available.value).toBe(true)
})

it('retries a failed initial fetch once the connection is ready', async () => {
  const { ensure, load, apply } = setup()
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(2)
  await expect(ensure()).rejects.toThrow('offline')
  events.emit('ready', undefined)
  await flushPromises()
  expect(apply).toHaveBeenCalledWith(2)
})

it('waits for data without starting a request before login', async () => {
  const { load, waitForAvailable, ensure } = setup()
  const ready = vi.fn()
  const waiting = waitForAvailable().then(ready)
  events.emit('ready', undefined)
  await flushPromises()

  expect(load).not.toHaveBeenCalled()
  expect(ready).not.toHaveBeenCalled()

  load.mockResolvedValue(1)
  await ensure()
  await waiting
  expect(ready).toHaveBeenCalledOnce()
})

it('can still use available data after a refresh fails', async () => {
  const { load, available, ensure, refresh } = setup()
  load.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('offline'))
  await ensure()
  await expect(refresh()).rejects.toThrow('offline')
  await ensure()

  expect(available.value).toBe(true)
  expect(load).toHaveBeenCalledTimes(2)
})

it.each([true, false])(
  'retries a queued refresh after an initial failure (retry succeeds: %s)',
  async succeeds => {
    const { ensure, load, apply, available, waitForAvailable } = setup()
    const initial = Promise.withResolvers<number>()
    const next = Promise.withResolvers<number>()
    load
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(next.promise)
      .mockResolvedValueOnce(3)
    const ready = vi.fn()
    const waiting = waitForAvailable().then(ready)
    const result = ensure()
    events.emit('ready', undefined)
    events.emit('ready', undefined)
    initial.reject(new Error('offline'))
    await flushPromises()
    expect(load).toHaveBeenCalledTimes(2)
    expect(available.value).toBe(false)
    expect(ready).not.toHaveBeenCalled()

    if (succeeds) {
      next.resolve(2)
      await result
    } else {
      next.reject(new Error('still offline'))
      await expect(result).rejects.toThrow('still offline')
      expect(ready).not.toHaveBeenCalled()
      await ensure()
    }

    await waiting
    expect(apply).toHaveBeenCalledExactlyOnceWith(succeeds ? 2 : 3)
    expect(available.value).toBe(true)
  }
)

it('keeps the replacement when the superseded request fails with a refresh queued', async () => {
  const { load, ensure, replace, apply, available } = setup()
  const stale = Promise.withResolvers<number>()
  load.mockReturnValueOnce(stale.promise)
  const loading = ensure()
  events.emit('ready', undefined)
  replace(7)
  stale.reject(new Error('disconnected'))
  await loading
  await ensure()
  expect(available.value).toBe(true)
  expect(apply).toHaveBeenCalledExactlyOnceWith(7)
  expect(load).toHaveBeenCalledOnce()
})

it('can retry if preparing the request throws synchronously', async () => {
  const { load, ensure, apply } = setup()
  load
    .mockImplementationOnce(() => {
      throw new Error('bad request')
    })
    .mockResolvedValueOnce(2)
  await expect(ensure()).rejects.toThrow('bad request')
  await ensure()
  expect(apply).toHaveBeenCalledExactlyOnceWith(2)
})

it('stops listening and discards pending work on disposal', async () => {
  const { load, ensure, apply, stop } = setup()
  load.mockResolvedValue(1)
  const result = ensure()
  events.emit('ready', undefined)
  stop()
  events.emit('ready', undefined)
  await result
  expect(load).toHaveBeenCalledOnce()
  expect(apply).not.toHaveBeenCalled()
})

it('waits for the queued sync while the initial result is already available', async () => {
  const { ensure, load, waitForAvailable, waitForCurrentSync } = setup()
  const queued = Promise.withResolvers<number>()
  load.mockResolvedValueOnce(1).mockReturnValueOnce(queued.promise)
  const ready = vi.fn()

  const pending = ensure()
  events.emit('ready', undefined)
  await waitForAvailable()
  const sync = waitForCurrentSync().then(ready)
  await flushPromises()

  expect(ready).not.toHaveBeenCalled()
  queued.resolve(2)
  await Promise.all([sync, pending])
  expect(ready).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledTimes(2)
})

it('reports the last failed sync until a newer result replaces it', async () => {
  const { ensure, refresh, load, waitForCurrentSync } = setup()
  const error = new Error('offline')
  load
    .mockResolvedValueOnce(1)
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce(3)
  await ensure()
  await expect(refresh()).rejects.toBe(error)
  await expect(waitForCurrentSync()).rejects.toBe(error)
  await ensure()
  expect(load).toHaveBeenCalledTimes(2)

  await refresh()
  await waitForCurrentSync()
  expect(load).toHaveBeenCalledTimes(3)
})

describe('background sync recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => {
      log.mockRestore()
      vi.useRealTimers()
    })
  })

  it.each([401, 403, 404, 408, 503])(
    'keeps a failed sync visible and retries only transient failures (HTTP %s)',
    async status => {
      const { ensure, load, waitForCurrentSync, apply } = setup()
      const error = { isAxiosError: true, response: { status } }
      load
        .mockResolvedValueOnce(1)
        .mockRejectedValueOnce(error)
        .mockResolvedValue(2)
      await ensure()
      events.emit('ready', undefined)
      await expect(waitForCurrentSync()).rejects.toBe(error)
      await vi.advanceTimersByTimeAsync(999)
      await expect(waitForCurrentSync()).rejects.toBe(error)
      expect(load).toHaveBeenCalledTimes(2)

      await vi.runAllTimersAsync()
      if (status === 408 || status === 503) {
        await waitForCurrentSync()
        expect(apply).toHaveBeenLastCalledWith(2)
        expect(load).toHaveBeenCalledTimes(3)
      } else {
        await expect(waitForCurrentSync()).rejects.toBe(error)
        expect(load).toHaveBeenCalledTimes(2)
      }
    }
  )

  it.each(['reset', 'replace', 'stop', 'ready', 'refresh'])(
    'cancels a scheduled retry on %s',
    async action => {
      const { ensure, refresh, load, replace, stop, apply } = setup()
      load
        .mockResolvedValueOnce(1)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(3)
      await ensure()
      events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
      await flushPromises()
      expect(vi.getTimerCount()).toBe(1)

      if (action === 'reset') events.emit('reset', undefined)
      if (action === 'replace') replace(2)
      if (action === 'stop') stop()
      if (action === 'ready') events.emit('ready', undefined)
      if (action === 'refresh') await refresh()

      await vi.runAllTimersAsync()
      const refreshed = action === 'ready' || action === 'refresh'
      expect(load).toHaveBeenCalledTimes(refreshed ? 3 : 2)
      if (action === 'replace') expect(apply).toHaveBeenLastCalledWith(2)
    }
  )

  it('shares one retry budget when a startup retry joins a ready sync', async () => {
    const resource = setup()
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const tasks = scope.run(useStartupTasks)
    if (!tasks) throw new Error('Missing startup tasks')

    resource.load.mockRejectedValue(new Error('offline'))
    tasks.start([resource])
    await flushPromises()

    events.emit('ready', undefined)
    tasks.retryFailed()
    await flushPromises()
    expect(vi.getTimerCount()).toBe(1)
    await vi.runAllTimersAsync()
    expect(resource.load).toHaveBeenCalledTimes(4)
    expect(tasks.isFailed(resource)).toBe(true)
  })

  it('coalesces retries when a sync is invalidated while it is running', async () => {
    const { ensure, load, waitForCurrentSync } = setup()
    const pending = Promise.withResolvers<number>()
    load
      .mockResolvedValueOnce(1)
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(3)
    await ensure()
    events.emit('ready', undefined)
    events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
    events.emit('CHANNEL_SUBSCRIBERS_CHANGED', {})
    pending.resolve(2)
    await flushPromises()
    expect(vi.getTimerCount()).toBe(1)

    await vi.runAllTimersAsync()
    await waitForCurrentSync()
    expect(load).toHaveBeenCalledTimes(4)
  })
})

it.each(['reset', 'replace'])(
  'releases sync waiters on %s before a stale request finishes',
  async action => {
    const { ensure, load, replace, waitForCurrentSync, apply } = setup()
    const pending = Promise.withResolvers<number>()
    load.mockReturnValueOnce(pending.promise)
    const loading = ensure()
    const finished = vi.fn()
    const waiting = waitForCurrentSync().then(finished)

    if (action === 'reset') events.emit('reset', undefined)
    else replace(2)

    await flushPromises()
    expect(finished).toHaveBeenCalledOnce()
    pending.reject(new Error('stale'))
    await Promise.all([loading, waiting])
    expect(apply.mock.calls).toEqual(action === 'reset' ? [] : [[2]])
  }
)
