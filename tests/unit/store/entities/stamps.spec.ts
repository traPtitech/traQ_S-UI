import { flushPromises } from '@vue/test-utils'
import type { Emitter } from 'mitt'
import { createPinia } from 'pinia'

import { wsListener } from '/@/lib/websocket'
import { useStampsStore } from '/@/store/entities/stamps'

const { getStamps } = vi.hoisted(() => ({ getStamps: vi.fn() }))

vi.mock('/@/lib/apis', () => ({
  default: { getStamps, getStamp: vi.fn() }
}))
vi.mock('/@/lib/websocket', async () => ({
  wsListener: (await import('mitt')).default()
}))

it('reuses Unicode stamps only within the authenticated session', async () => {
  const events = wsListener as typeof wsListener &
    Emitter<Record<string, unknown>>
  const { fetchStamps, stampsMap, stampsMapInitialFetchPromise } =
    useStampsStore(createPinia())
  getStamps.mockImplementation(async (_, type) => ({ data: [{ id: type }] }))

  await fetchStamps()
  await stampsMapInitialFetchPromise
  events.emit('ready', undefined)
  await flushPromises()

  expect(getStamps.mock.calls.map(([, type]) => type)).toEqual([
    'unicode',
    'original',
    'original'
  ])
  expect([...stampsMap.value.keys()]).toEqual(['unicode', 'original'])

  events.emit('reset', undefined)
  expect(stampsMap.value.size).toBe(0)
  const ready = vi.fn()
  void stampsMapInitialFetchPromise.then(ready)
  await flushPromises()
  expect(ready).not.toHaveBeenCalled()

  await fetchStamps()
  expect(ready).toHaveBeenCalledOnce()
  expect(getStamps.mock.calls.slice(-2).map(([, type]) => type)).toEqual([
    'unicode',
    'original'
  ])
})
