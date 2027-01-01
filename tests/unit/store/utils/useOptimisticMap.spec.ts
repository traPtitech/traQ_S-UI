import { flushPromises } from '@vue/test-utils'

import { useOptimisticMap } from '/@/store/utils/useOptimisticMap'

it('keeps unsent changes visible and rolls back to the latest confirmed state', async () => {
  const onSaved = vi.fn()
  const onSettled = vi.fn()
  const state = useOptimisticMap<string, number>({ onSaved, onSettled })
  state.replaceConfirmed(new Map([['a', 1]]))
  state.update('a', 2)
  state.update('a', 3)
  state.replaceConfirmed(new Map([['a', 4]]))
  expect(state.values.value.get('a')).toBe(3)
  expect(state.isPending('a')).toBe(true)
  await state.commit('a', async () => {
    throw new Error('offline')
  })
  expect(state.get('a')).toBe(4)
  expect(state.isPending('a')).toBe(false)
  expect(onSettled).toHaveBeenCalledExactlyOnceWith('a')
  expect(onSaved).not.toHaveBeenCalled()
})

it('keeps the latest choice pending until its own commit', async () => {
  const onSaved = vi.fn()
  const onSettled = vi.fn()
  const state = useOptimisticMap<string, number>({ onSaved, onSettled })
  const response = Promise.withResolvers<void>()
  state.update('a', 1)
  const first = state.commit('a', () => response.promise)
  state.update('a', 2)
  const queued = vi.fn()
  await state.commit('a', queued)
  state.update('a', 3)
  response.resolve()
  await first
  expect(queued).not.toHaveBeenCalled()
  expect(state.get('a')).toBe(3)
  expect(onSaved).toHaveBeenCalledExactlyOnceWith('a', 1)
  expect(onSettled).not.toHaveBeenCalled()
  expect(state.isPending('a')).toBe(true)

  await state.commit('a', queued)
  expect(queued).toHaveBeenCalledExactlyOnceWith(3)
  expect(onSaved).toHaveBeenLastCalledWith('a', 3)
  expect(onSettled).toHaveBeenCalledExactlyOnceWith('a')
  expect(state.isPending('a')).toBe(false)
})

it('uses the queued save method and isolates it from a later session', async () => {
  const onSaved = vi.fn()
  const onSettled = vi.fn()
  const state = useOptimisticMap<string, number>({ onSaved, onSettled })
  const response = Promise.withResolvers<void>()
  const late = Promise.withResolvers<void>()
  state.update('a', 1)
  const first = state.commit('a', () => response.promise)
  state.update('a', 2)
  const dispatch = vi.fn(() => late.promise)
  await state.commit('a', dispatch)
  expect(dispatch).not.toHaveBeenCalled()

  response.reject(new Error('offline'))
  await first
  expect(dispatch).toHaveBeenCalledExactlyOnceWith(2)
  state.clear()
  state.replaceConfirmed(new Map([['a', 4]]))
  late.resolve()
  await flushPromises()
  expect(onSettled).not.toHaveBeenCalled()
  expect(state.isPending('a')).toBe(false)
  expect(state.get('a')).toBe(4)
  expect(onSaved).not.toHaveBeenCalled()
})
