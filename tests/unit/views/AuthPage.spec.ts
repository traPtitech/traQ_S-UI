import type { MyUserDetail } from '@traptitech/traq'
import { UserAccountState } from '@traptitech/traq'

import { createApp, defineComponent } from 'vue'
import { routerKey } from 'vue-router'

import type { VueWrapper } from '@vue/test-utils'
import { flushPromises, mount } from '@vue/test-utils'
import { AxiosHeaders } from 'axios'
import { createPinia, disposePinia } from 'pinia'
import type { MockInstance } from 'vitest'

import AuthenticateMainView from '/@/components/Authenticate/AuthenticateMainView.vue'
import apis from '/@/lib/apis'
import { telemetry } from '/@/lib/telemetry'
import { setupWebSocket, ws } from '/@/lib/websocket'
import router, { RouteName } from '/@/router'
import { sessionInvalidated, useMeStore } from '/@/store/domain/me'
import useLoginCheck from '/@/views/composables/useLoginCheck'

vi.mock('/@/lib/telemetry', () => ({
  telemetry: { trackAppStarted: vi.fn() }
}))

const { on } = vi.hoisted(() => ({ on: vi.fn() }))

vi.mock('/@/lib/websocket', () => ({
  wsListener: { on },
  ws: { disconnect: vi.fn() },
  setupWebSocket: vi.fn()
}))

vi.mock('/@/lib/notification/notification', () => ({
  startNotificationSession: vi.fn(),
  logoutNotifications: vi.fn()
}))

vi.mock('/@/components/Authenticate/AuthenticateMainView.vue', () => ({
  default: {
    props: ['show', 'type'],
    render: () => null
  }
}))

vi.mock('/@/views/MainPage.vue', () => ({
  default: { render: () => null }
}))

const me: MyUserDetail = {
  id: 'test-user',
  name: 'test-user',
  displayName: 'Test User',
  iconFileId: '',
  bot: false,
  state: UserAccountState.active,
  bio: '',
  groups: [],
  tags: [],
  updatedAt: '2026-01-01T00:00:00Z',
  lastOnline: null,
  twitterId: '',
  permissions: [],
  homeChannel: null
}

const meResponse = {
  data: me,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: { headers: new AxiosHeaders() }
}

// App.vue と同じく、認証画面を再利用しながらルートの props を切り替える。
const AuthRouter = defineComponent({
  template: `
    <router-view v-slot="{ Component }">
      <keep-alive>
        <component :is="Component" />
      </keep-alive>
    </router-view>
  `
})

describe('AuthPage', () => {
  const pinia = createPinia()

  let getMe: MockInstance<typeof apis.getMe>
  let wrapper: VueWrapper | undefined

  const mountPage = () => {
    wrapper = mount(AuthRouter, {
      global: { plugins: [pinia, router] }
    })
    return wrapper
  }

  beforeEach(() => {
    vi.mocked(ws.disconnect).mockClear()
    vi.mocked(telemetry.trackAppStarted).mockClear()
    getMe = vi.spyOn(apis, 'getMe').mockRejectedValue({
      isAxiosError: true,
      response: { status: 401 }
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('preserves the OAuth return URL when the login-page session check returns 401', async () => {
    const returnUrl =
      '/api/v3/oauth2/authorize?client_id=test&response_type=code&state=original-state'

    await router.replace({
      name: RouteName.Login,
      query: { redirect: returnUrl }
    })

    const page = mountPage()
    await vi.waitFor(() =>
      expect(page.getComponent(AuthenticateMainView).props('show')).toBe(true)
    )

    expect(getMe).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe(RouteName.Login)
    expect(router.currentRoute.value.query['redirect']).toBe(returnUrl)
    expect(new URL(location.href).searchParams.get('redirect')).toBe(returnUrl)
    expect(page.getComponent(AuthenticateMainView).props('show')).toBe(true)
  })

  it('shows the login page without a return URL when logged out', async () => {
    await router.replace({ name: RouteName.Login })
    const page = mountPage()
    await flushPromises()

    expect(getMe).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe('/login')
    expect(page.getComponent(AuthenticateMainView).props()).toMatchObject({
      type: RouteName.Login,
      show: true
    })
  })

  it('tracks one app start after the first successful session check', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    const { fetchMe } = useMeStore(storePinia)

    expect(await fetchMe(false)).toBeUndefined()
    expect(telemetry.trackAppStarted).not.toHaveBeenCalled()

    getMe.mockResolvedValue(meResponse)
    await Promise.all([fetchMe(), fetchMe()])

    expect(telemetry.trackAppStarted).toHaveBeenCalledOnce()
  })

  it('keeps the registration page open when logged out without retrying 401', async () => {
    await router.replace({ name: RouteName.Registration })
    const page = mountPage()
    await flushPromises()

    expect(getMe).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe(RouteName.Registration)
    expect(page.getComponent(AuthenticateMainView).props()).toMatchObject({
      type: RouteName.Registration,
      show: true
    })
  })

  it('sends a logged-out consent visitor to login while preserving the consent URL', async () => {
    await router.replace({
      name: RouteName.Consent,
      query: {
        client_id: 'test',
        scopes: 'read write',
        state: 'original-state'
      }
    })
    const consentUrl = router.currentRoute.value.fullPath
    const page = mountPage()
    await flushPromises()

    expect(getMe).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe(RouteName.Login)
    expect(router.currentRoute.value.query['redirect']).toBe(consentUrl)
    expect(page.getComponent(AuthenticateMainView).props()).toMatchObject({
      type: RouteName.Login,
      show: true
    })
  })

  it.each([RouteName.Login, RouteName.Registration])(
    'sends an already logged-in %s visitor to the main page',
    async name => {
      getMe.mockResolvedValue(meResponse)
      await router.replace({ name })
      const page = mountPage()
      await flushPromises()

      expect(getMe).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.name).toBe(RouteName.Index)
      expect(page.findComponent(AuthenticateMainView).exists()).toBe(false)
    }
  )

  it('honors an internal return URL when already logged in', async () => {
    getMe.mockResolvedValue(meResponse)
    const returnUrl = '/channels/test?message=message-id'
    await router.replace({
      name: RouteName.Login,
      query: { redirect: returnUrl }
    })
    mountPage()
    await flushPromises()

    expect(getMe).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe(returnUrl)
  })

  it('shows consent when already logged in', async () => {
    getMe.mockResolvedValue(meResponse)
    await router.replace({
      name: RouteName.Consent,
      query: { client_id: 'test', scopes: 'read' }
    })
    const consentUrl = router.currentRoute.value.fullPath
    const page = mountPage()
    await flushPromises()

    expect(getMe).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe(consentUrl)
    expect(page.getComponent(AuthenticateMainView).props()).toMatchObject({
      type: RouteName.Consent,
      show: true
    })
  })

  it('switches between login and registration without redirect loops', async () => {
    await router.replace({ name: RouteName.Login })
    const page = mountPage()
    await flushPromises()

    await router.push({ name: RouteName.Registration })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe(RouteName.Registration)
    expect(page.getComponent(AuthenticateMainView).props('type')).toBe(
      RouteName.Registration
    )

    await router.push({ name: RouteName.Login })
    await flushPromises()
    expect(getMe).toHaveBeenCalledTimes(3)
    expect(router.currentRoute.value.name).toBe(RouteName.Login)
    expect(page.getComponent(AuthenticateMainView).props('show')).toBe(true)
  })

  it('still redirects a logged-out visitor away from a protected page', async () => {
    const removeRoute = router.addRoute({
      path: '/auth-test-protected',
      component: {
        setup() {
          useLoginCheck()
          return () => null
        }
      }
    })
    try {
      await router.replace('/auth-test-protected')
      const page = mountPage()
      await flushPromises()

      expect(router.currentRoute.value.name).toBe(RouteName.Login)
      expect(page.getComponent(AuthenticateMainView).props('show')).toBe(true)
    } finally {
      removeRoute()
    }
  })

  it('refreshes once after overlapping profile updates', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    on.mockClear()

    const { fetchMe, detail } = useMeStore(storePinia)
    const update = on.mock.calls.find(([type]) => type === 'USER_UPDATED')?.[1]
    getMe.mockResolvedValue(meResponse)
    await fetchMe()

    const pending = fetchMe()
    update({ id: me.id })
    update({ id: me.id })

    const updated = { ...me, displayName: 'Updated' }
    getMe.mockResolvedValue({ ...meResponse, data: updated })

    await pending
    expect(getMe).toHaveBeenCalledTimes(3)
    expect(detail.value).toEqual(updated)
  })

  it('starts a fresh profile request when login succeeds before a pending 401', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    const { login, fetchMe, detail } = useMeStore(storePinia)

    const beforeLogin = Promise.withResolvers<typeof meResponse>()
    getMe.mockReturnValueOnce(beforeLogin.promise).mockResolvedValue(meResponse)

    vi.spyOn(apis, 'login').mockResolvedValue({
      ...meResponse,
      data: undefined
    })

    const push = vi.spyOn(router, 'push')

    const previous = fetchMe(false)
    await login({ name: me.name, password: 'password' })
    const current = fetchMe()
    beforeLogin.reject({ isAxiosError: true, response: { status: 401 } })

    expect(await current).toEqual(me)
    expect(await previous).toBe(sessionInvalidated)
    expect(detail.value).toEqual(me)
    expect(getMe).toHaveBeenCalledTimes(2)
    expect(push).not.toHaveBeenCalled()
  })

  it('keeps the session usable when logout fails', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    const { logout, fetchMe, detail } = useMeStore(storePinia)

    getMe.mockResolvedValue(meResponse)
    await fetchMe()

    const request =
      Promise.withResolvers<Awaited<ReturnType<typeof apis.logout>>>()
    vi.spyOn(apis, 'logout').mockReturnValue(request.promise)
    const pending = logout()

    expect(await fetchMe()).toBe(sessionInvalidated)
    expect(getMe).toHaveBeenCalledOnce()

    request.reject(new Error('Logout failed'))
    await expect(pending).rejects.toThrow('Logout failed')

    expect(ws.disconnect).not.toHaveBeenCalled()
    expect(detail.value).toEqual(me)
    expect(await fetchMe()).toEqual(me)
    expect(getMe).toHaveBeenCalledTimes(2)
  })

  it('ignores an old login check after logout and a new login', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    const { logout, fetchMe, detail, retrying } = useMeStore(storePinia)
    getMe.mockResolvedValue(meResponse)
    await fetchMe()

    vi.useFakeTimers()
    getMe.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 503 }
    })
    vi.spyOn(apis, 'logout').mockResolvedValue({
      ...meResponse,
      data: undefined
    })
    const replace = vi.spyOn(router, 'replace')

    wrapper = mount(
      {
        setup() {
          useLoginCheck()
          return () => null
        }
      },
      { global: { plugins: [storePinia], provide: { [routerKey]: router } } }
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(retrying.value).toBe(true)

    await logout()
    expect(ws.disconnect).toHaveBeenCalledOnce()

    await fetchMe()
    await vi.advanceTimersByTimeAsync(1000)

    expect(detail.value).toEqual(me)
    expect(replace).not.toHaveBeenCalled()
    expect(setupWebSocket).not.toHaveBeenCalled()
  })

  it('shares retries through a prolonged outage without losing the session', async ({
    onTestFinished
  }) => {
    const storePinia = createPinia()
    onTestFinished(() => disposePinia(storePinia))
    createApp(AuthRouter).use(storePinia).provide(routerKey, router)
    const { fetchMe, retrying, detail } = useMeStore(storePinia)
    const push = vi.spyOn(router, 'push')

    getMe.mockResolvedValueOnce(meResponse)
    await fetchMe()
    vi.useFakeTimers()

    getMe.mockRejectedValue({ isAxiosError: true, response: { status: 503 } })
    const pending = Promise.all([fetchMe(), fetchMe()])
    await vi.advanceTimersByTimeAsync(11000)

    expect(retrying.value).toBe(true)
    expect(detail.value?.id).toBe(me.id)
    expect(getMe).toHaveBeenCalledTimes(5)
    expect(push).not.toHaveBeenCalled()

    getMe.mockResolvedValue(meResponse)
    await vi.advanceTimersByTimeAsync(4000)
    expect(await pending).toEqual([me, me])
    expect(retrying.value).toBe(false)
  })

  it('still retries a server error during the authentication check', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    getMe
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 500 }
      })
      .mockResolvedValue(meResponse)

    await router.replace({
      name: RouteName.Consent,
      query: { client_id: 'test', scopes: 'read' }
    })

    const page = mountPage()
    await flushPromises()
    expect(getMe).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    expect(getMe).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe(RouteName.Consent)
    expect(page.getComponent(AuthenticateMainView).props('show')).toBe(true)
  })
})
