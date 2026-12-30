import { routerKey } from 'vue-router'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'

import AccountState from '/@/components/Settings/SessionTab/AccountState.vue'
import { useMeStore } from '/@/store/domain/me'

const { logout, getMe } = vi.hoisted(() => ({
  logout: vi.fn(),
  getMe: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({ default: { logout, getMe } }))

vi.mock('/@/lib/websocket', () => ({
  ws: { disconnect: vi.fn() },
  wsListener: { on: vi.fn() }
}))

vi.mock('/@/lib/notification/notification', () => ({
  startNotificationSession: vi.fn(),
  logoutNotifications: vi.fn()
}))
vi.mock('/@/lib/telemetry', () => ({ telemetry: { trackAppStarted: vi.fn() } }))

const setup = async () => {
  const pinia = createPinia()
  const push = vi.fn()
  const errorHandler = vi.fn()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

  const wrapper = mount(AccountState, {
    global: {
      plugins: [pinia],
      provide: { [routerKey]: { push } },
      config: { errorHandler },
      mocks: { $boolAttr: (value: boolean) => value || undefined }
    }
  })

  onTestFinished(() => {
    wrapper.unmount()
    disposePinia(pinia)
  })

  const store = useMeStore(pinia)
  getMe.mockResolvedValueOnce({ data: { id: 'test-user' } })
  await store.fetchMe()

  const current = wrapper.get('button:first-child')
  const all = wrapper.get('button:last-child')
  const disabled = () =>
    [current, all].map(button => button.attributes('disabled') !== undefined)

  return { current, all, disabled, push, confirm, errorHandler, store }
}

afterEach(() => {
  logout.mockReset()
  getMe.mockReset()
  vi.restoreAllMocks()
})

it.each([false, true])(
  'locks both actions until navigation finishes (allSession=%s)',
  async allSession => {
    const { current, all, disabled, push, confirm } = await setup()
    const request = Promise.withResolvers<void>()
    const navigation = Promise.withResolvers<void>()

    logout.mockReturnValue(request.promise)
    push.mockReturnValue(navigation.promise)

    const [first, second] = allSession ? [all, current] : [current, all]
    await first.trigger('click')
    expect(disabled()).toEqual([true, true])

    await second.trigger('click')
    expect(logout).toHaveBeenCalledExactlyOnceWith(undefined, allSession)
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

it('allows the login page to check the session while navigation is pending', async () => {
  const { store, push, disabled } = await setup()
  const navigation = Promise.withResolvers<void>()

  push.mockReturnValue(navigation.promise)
  getMe.mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } })

  const pending = store.logout()
  await flushPromises()

  expect(push).toHaveBeenCalledWith('/login')
  expect(disabled()).toEqual([true, true])
  expect(await store.fetchMe(false)).toBeUndefined()
  expect(getMe).toHaveBeenCalledTimes(2)

  navigation.resolve()
  await pending
  expect(disabled()).toEqual([false, false])
})

it('keeps both actions available after cancelling all-session logout', async () => {
  const { all, disabled, confirm } = await setup()
  confirm.mockReturnValue(false)

  await all.trigger('click')
  expect(logout).not.toHaveBeenCalled()
  expect(disabled()).toEqual([false, false])
})

it.each(['logout', 'navigation'])(
  'unlocks both actions when %s fails',
  async step => {
    const { current, disabled, push, errorHandler } = await setup()
    const failure = new Error(step)
    const action = step === 'logout' ? logout : push
    action.mockRejectedValue(failure)

    await current.trigger('click')
    await flushPromises()
    expect(errorHandler.mock.calls[0]?.[0]).toBe(failure)
    expect(disabled()).toEqual([false, false])
  }
)
