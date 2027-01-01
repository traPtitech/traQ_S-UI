import { ChannelSubscribeLevel } from '@traptitech/traq'

import { effectScope } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { onTestFinished } from 'vitest'

import createBeaconDispatcher from '/@/lib/beacon'
import { useChannelSubscriptions } from '/@/store/domain/useChannelSubscriptions'

const { socket, load, save } = await vi.hoisted(async () => ({
  socket: (await import('mitt')).default<{ reset: void; ready: void }>(),
  load: vi.fn(),
  save: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: { getMyChannelSubscriptions: load, setChannelSubscribeLevel: save }
}))
vi.mock('/@/lib/beacon', () => ({ default: vi.fn() }))
vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))

const { none, subscribed, notified } = ChannelSubscribeLevel
const setup = () => {
  vi.clearAllMocks()
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const state = scope.run(useChannelSubscriptions)
  if (!state) throw new Error('Missing subscription state')
  return state
}

it('keeps the saved level if an older snapshot arrives after saving', async () => {
  const state = setup()
  const response = Promise.withResolvers<{ data: never[] }>()
  load.mockReturnValueOnce(response.promise)
  const loading = state.ensureSubscriptions()
  await state.changeSubscriptionLevel('a', notified)
  await state.flushSubscription('a')
  response.resolve({ data: [] })
  await loading
  expect(state.getSubscriptionLevel('a')).toBe(notified)
})

it('rolls back to the latest server level on failure', async () => {
  const state = setup()
  await state.changeSubscriptionLevel('a', notified)
  load.mockResolvedValueOnce({ data: [{ channelId: 'a', level: subscribed }] })
  await state.ensureSubscriptions()
  expect(state.getSubscriptionLevel('a')).toBe(notified)
  save.mockRejectedValueOnce(new Error('offline'))
  await state.flushSubscription('a')
  expect(state.getSubscriptionLevel('a')).toBe(subscribed)
})

it('serializes writes for a channel even when the earlier request fails', async () => {
  const state = setup()
  const first = Promise.withResolvers<void>()
  save.mockReturnValueOnce(first.promise)
  await state.changeSubscriptionLevel('a', subscribed)
  const saving = state.flushSubscription('a')
  await state.changeSubscriptionLevel('a', notified)
  await state.flushSubscription('a')
  expect(save).toHaveBeenCalledOnce()
  first.reject(new Error('offline'))
  await saving
  await flushPromises()
  expect(save).toHaveBeenLastCalledWith('a', { level: notified })
  expect(state.getSubscriptionLevel('a')).toBe(notified)
})

it('drops old responses and pending changes on reset', async () => {
  const state = setup()
  const first = Promise.withResolvers<void>()
  save.mockReturnValueOnce(first.promise)
  await state.changeSubscriptionLevel('a', subscribed)
  const saving = state.flushSubscription('a')
  await state.changeSubscriptionLevel('b', notified)
  socket.emit('reset')
  first.resolve()
  await saving
  await state.flushSubscription('b')
  expect(save).toHaveBeenCalledOnce()
  expect(state.getSubscriptionLevel('a')).toBe(none)
  expect(state.getSubscriptionLevel('b')).toBe(none)
})

it.each([true, false])(
  'rolls a failed later write back to the last confirmed level (first succeeds: %s)',
  async firstSucceeds => {
    const state = setup()
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    save.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    await state.changeSubscriptionLevel('a', subscribed)
    const saving = state.flushSubscription('a')
    await state.changeSubscriptionLevel('a', notified)
    await state.flushSubscription('a')
    expect(save).toHaveBeenCalledOnce()

    if (firstSucceeds) first.resolve()
    else first.reject(new Error('offline'))
    await saving
    expect(state.getSubscriptionLevel('a')).toBe(notified)
    expect(save.mock.calls).toEqual([
      ['a', { level: subscribed }],
      ['a', { level: notified }]
    ])
    second.reject(new Error('timeout'))
    await flushPromises()
    expect(state.getSubscriptionLevel('a')).toBe(
      firstSucceeds ? subscribed : none
    )
  }
)

it('isolates pending writes by channel and skips an intermediate choice', async () => {
  const state = setup()
  const slow = Promise.withResolvers<void>()
  save.mockReturnValueOnce(slow.promise)
  await state.changeSubscriptionLevel('a', subscribed)
  const first = state.flushSubscription('a')
  await state.changeSubscriptionLevel('a', none)
  await state.flushSubscription('a')
  await state.changeSubscriptionLevel('a', notified)
  await state.flushSubscription('a')
  await state.changeSubscriptionLevel('b', subscribed)
  await state.flushSubscription('b')
  expect(save.mock.calls).toEqual([
    ['a', { level: subscribed }],
    ['b', { level: subscribed }]
  ])
  slow.resolve()
  await first
  await flushPromises()
  expect(save).toHaveBeenCalledTimes(3)
  expect(save).toHaveBeenLastCalledWith('a', { level: notified })
  expect(state.getSubscriptionLevel('b')).toBe(subscribed)
})

it('isolates an in-flight save after reset even when the same channel is edited again', async () => {
  const state = setup()
  const previous = Promise.withResolvers<void>()
  const current = Promise.withResolvers<void>()
  save
    .mockReturnValueOnce(previous.promise)
    .mockReturnValueOnce(current.promise)
  await state.changeSubscriptionLevel('a', notified)
  const old = state.flushSubscription('a')
  socket.emit('reset')
  await state.changeSubscriptionLevel('a', subscribed)
  const saving = state.flushSubscription('a')
  previous.resolve()
  await old
  expect(state.getSubscriptionLevel('a')).toBe(subscribed)
  current.reject(new Error('offline'))
  await saving
  expect(state.getSubscriptionLevel('a')).toBe(none)
  expect(save).toHaveBeenCalledTimes(2)
})

it('rolls back a debounced sequence to the confirmed level on failure', async () => {
  const state = setup()
  save.mockRejectedValueOnce(new Error('offline'))

  await state.changeSubscriptionLevel('a', subscribed)
  await state.changeSubscriptionLevel('a', notified)
  expect(state.getSubscriptionLevel('a')).toBe(notified)
  await state.flushSubscription('a')

  expect(save).toHaveBeenCalledExactlyOnceWith('a', { level: notified })
  expect(state.getSubscriptionLevel('a')).toBe(none)
})

it('dispatches the latest queued edit once on departure during a save', async () => {
  const state = setup()
  const first = Promise.withResolvers<void>()
  const dispatch = vi.fn().mockResolvedValue(undefined)
  save.mockReturnValueOnce(first.promise)
  await state.changeSubscriptionLevel('a', subscribed)
  window.dispatchEvent(new Event('blur'))
  vi.mocked(createBeaconDispatcher).mockResolvedValueOnce(dispatch)
  await state.changeSubscriptionLevel('a', notified)
  window.dispatchEvent(new Event('blur'))
  expect(dispatch).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('beforeunload'))
  window.dispatchEvent(new Event('pagehide'))
  expect(dispatch).toHaveBeenCalledOnce()
  first.resolve()
  await flushPromises()
  expect(save).toHaveBeenCalledOnce()
  expect(dispatch).toHaveBeenCalledOnce()
  expect(state.getSubscriptionLevel('a')).toBe(notified)
})

it('starts a keepalive request on blur without sending it twice on departure', async () => {
  const state = setup()
  const pending = Promise.withResolvers<void>()
  const dispatch = vi.fn().mockReturnValue(pending.promise)
  vi.mocked(createBeaconDispatcher).mockResolvedValueOnce(dispatch)
  await state.changeSubscriptionLevel('a', subscribed)
  window.dispatchEvent(new Event('blur'))
  expect(dispatch).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('pagehide'))
  expect(dispatch).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  pending.resolve()
  await flushPromises()
})

it('uses the API if the keepalive request could not be prepared', async () => {
  const state = setup()
  vi.mocked(createBeaconDispatcher).mockRejectedValueOnce(new Error('config'))
  await state.changeSubscriptionLevel('a', notified)
  await state.flushSubscription('a')
  expect(save).toHaveBeenCalledExactlyOnceWith('a', { level: notified })
})
