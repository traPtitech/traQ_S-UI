import { routerKey } from 'vue-router'

import { flushPromises, mount } from '@vue/test-utils'

import AccountState from '/@/components/Settings/SessionTab/AccountState.vue'

const { logout } = vi.hoisted(() => ({ logout: vi.fn() }))

vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ logout })
}))

const setup = () => {
  const push = vi.fn()
  const errorHandler = vi.fn()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

  const wrapper = mount(AccountState, {
    global: {
      provide: { [routerKey]: { push } },
      config: { errorHandler },
      mocks: { $boolAttr: (value: boolean) => value || undefined }
    }
  })

  onTestFinished(() => wrapper.unmount())

  const current = wrapper.get('button:first-child')
  const all = wrapper.get('button:last-child')
  const disabled = () =>
    [current, all].map(button => button.attributes('disabled') !== undefined)

  return { current, all, disabled, push, confirm, errorHandler }
}

afterEach(() => {
  logout.mockReset()
  vi.restoreAllMocks()
})

it.each([false, true])(
  'locks both actions until navigation finishes (allSession=%s)',
  async allSession => {
    const { current, all, disabled, push, confirm } = setup()
    const request = Promise.withResolvers<void>()
    const navigation = Promise.withResolvers<void>()

    logout.mockReturnValue(request.promise)
    push.mockReturnValue(navigation.promise)

    const [first, second] = allSession ? [all, current] : [current, all]
    await first.trigger('click')
    expect(disabled()).toEqual([true, true])

    await second.trigger('click')
    expect(logout).toHaveBeenCalledExactlyOnceWith({ allSession })
    expect(confirm).toHaveBeenCalledTimes(allSession ? 1 : 0)

    request.resolve()
    await flushPromises()
    expect(push).toHaveBeenCalledExactlyOnceWith('/login')
    expect(disabled()).toEqual([true, true])

    navigation.resolve()
    await flushPromises()
    expect(disabled()).toEqual([false, false])
  }
)

it('keeps both actions available after cancelling all-session logout', async () => {
  const { all, disabled, confirm } = setup()
  confirm.mockReturnValue(false)

  await all.trigger('click')
  expect(logout).not.toHaveBeenCalled()
  expect(disabled()).toEqual([false, false])
})

it.each(['logout', 'navigation'])(
  'unlocks both actions when %s fails',
  async step => {
    const { current, disabled, push, errorHandler } = setup()
    const failure = new Error(step)
    const action = step === 'logout' ? logout : push
    action.mockRejectedValue(failure)

    await current.trigger('click')
    await flushPromises()
    expect(errorHandler.mock.calls[0]?.[0]).toBe(failure)
    expect(disabled()).toEqual([false, false])
  }
)
