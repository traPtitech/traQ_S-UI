import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { flushPromises, mount } from '@vue/test-utils'
import { set } from 'idb-keyval'
import { createPinia, disposePinia } from 'pinia'

import NotificationState from '/@/components/Settings/BrowserTab/NotificationState.vue'
import { key, storeName } from '/@/composables/storage/useIndexedDbValue'
import { provideNotificationRegistration } from '/@/composables/useNotificationRegistration'
import { setupNotificationNavigation } from '/@/lib/notification/navigation'
import { createStoreWithMigrations } from '/@/lib/storage/indexedDb'
import { RouteName } from '/@/router'
import { useMeStore } from '/@/store/domain/me'
import SettingsPage from '/@/views/SettingsPage.vue'

const { getMe, registerFCMDevice, getToken, deleteToken, onMessage } =
  vi.hoisted(() => ({
    getMe: vi.fn(),
    registerFCMDevice:
      vi.fn<
        (
          body: { token: string },
          options: { signal: AbortSignal }
        ) => Promise<void>
      >(),
    getToken: vi.fn(),
    deleteToken: vi.fn(),
    onMessage: vi.fn()
  }))

vi.mock('/@/lib/apis', () => ({
  default: { getMe, login: vi.fn(), logout: vi.fn(), registerFCMDevice }
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: vi.fn() },
  ws: { disconnect: vi.fn() },
  setupWebSocket: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('/@/lib/telemetry', () => ({ telemetry: { trackAppStarted: vi.fn() } }))
vi.mock('firebase/app', () => ({ initializeApp: () => ({}) }))
vi.mock('firebase/messaging', () => ({
  getMessaging: () => ({}),
  getToken,
  deleteToken,
  onMessage
}))
vi.mock('/@/components/Settings/DesktopSetting.vue', () => ({
  default: { template: '<slot />' }
}))
vi.mock('/@/components/Settings/MobileSetting.vue', () => ({
  default: { template: '<slot />' }
}))

const sentTokens = () =>
  registerFCMDevice.mock.calls.map(([body]) => body.token)

const tokenConflict = {
  isAxiosError: true,
  response: {
    status: 400,
    data: { message: 'the Token has already been associated with other user' }
  }
}

const receive = (title: string) => {
  const listener = onMessage.mock.lastCall?.[1]
  listener({ data: { title, tag: 'c:1' } })
}

const App = defineComponent({
  setup() {
    const { registrationState } = provideNotificationRegistration()
    return { registrationState }
  },
  template: `
    <router-view v-slot="{ Component }">
      <keep-alive>
        <component :is="Component" />
      </keep-alive>
    </router-view>
  `
})

const setup = async (
  permission: NotificationPermission,
  initialWorker: {
    active?: object
    installing?: EventTarget
    pushManager?: { getSubscription: () => Promise<object | null> }
  } = { active: {} }
) => {
  const notifications = {
    permission,
    requestPermission: vi.fn(async () => (notifications.permission = 'granted'))
  }
  const showNotification = vi.fn()
  const pushManager = { getSubscription: async () => ({}) }
  initialWorker.pushManager ??= pushManager

  const worker = {
    ready: Promise.resolve({ showNotification }),
    register: vi
      .fn()
      .mockResolvedValueOnce(initialWorker)
      .mockResolvedValue({ active: {}, pushManager }),
    addEventListener: vi.fn()
  }

  vi.stubEnv('DEV', false)
  vi.stubGlobal('Notification', notifications)
  vi.stubGlobal('navigator', { serviceWorker: worker })

  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/settings',
        name: RouteName.Settings,
        component: SettingsPage,
        children: [
          { path: 'browser', component: NotificationState },
          { path: 'profile', component: { render: () => null } }
        ]
      },
      { path: '/login', component: { render: () => null } }
    ]
  })

  setupNotificationNavigation(router)
  await router.push('/settings/browser')
  const wrapper = mount(App, {
    global: {
      plugins: [pinia, router],
      mocks: { $boolAttr: (value: boolean) => value || undefined }
    }
  })

  onTestFinished(() => {
    wrapper.unmount()
    disposePinia(pinia)
  })

  const store = useMeStore(pinia)
  return { wrapper, store, router, worker, notifications, showNotification }
}

beforeEach(() => {
  getMe.mockResolvedValue({ data: { id: 'user' } })
  onMessage.mockReturnValue(vi.fn())
  getToken.mockResolvedValue('token')
  deleteToken.mockResolvedValue(true)
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('設定画面を直接開いて許可するとメイン画面に移動する前に登録する', async () => {
  const { wrapper, notifications } = await setup('default')
  await vi.waitFor(() => expect(wrapper.find('button').exists()).toBe(true))
  expect(wrapper.vm.registrationState).toBe('idle')
  expect(notifications.requestPermission).not.toHaveBeenCalled()
  expect(getToken).not.toHaveBeenCalled()

  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(sentTokens()).toEqual(['token'])
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('ブラウザ設定を開き直すと復帰イベントなしでも最新の権限で登録する', async () => {
  const { router, wrapper, notifications } = await setup('denied')
  const toggle = '[role="switch"]'
  await vi.waitFor(() =>
    expect(wrapper.get(toggle).attributes('aria-checked')).toBe('false')
  )

  await router.push('/settings/profile')
  notifications.permission = 'granted'
  await router.push('/settings/browser')
  await flushPromises()

  expect(wrapper.get(toggle).attributes('aria-checked')).toBe('true')
  expect(sentTokens()).toEqual(['token'])
})

it('トークン取得中も端末登録中も通知を受信した時点で表示する', async () => {
  const token = Promise.withResolvers<string>()
  const registration = Promise.withResolvers<void>()
  getToken.mockReturnValueOnce(token.promise)
  registerFCMDevice.mockReturnValueOnce(registration.promise)

  const { showNotification } = await setup('granted')
  await vi.waitFor(() => expect(getToken).toHaveBeenCalledOnce())
  receive('取得中')
  await flushPromises()
  expect(showNotification).toHaveBeenCalledWith('取得中', expect.anything())

  token.resolve('token')
  await flushPromises()
  expect(sentTokens()).toEqual(['token'])

  receive('登録中')
  await flushPromises()
  expect(showNotification).toHaveBeenCalledWith('登録中', expect.anything())

  registration.resolve()
  await flushPromises()
  receive('登録後')
  await flushPromises()
  expect(showNotification.mock.calls.map(([title]) => title)).toEqual([
    '取得中',
    '登録中',
    '登録後'
  ])
})

it('通知権限が取り消されたら購読を解除し、再許可後に購読を再開する', async () => {
  const unsubscribe = vi.fn()
  onMessage.mockReturnValueOnce(unsubscribe)
  const registration = Promise.withResolvers<void>()
  registerFCMDevice.mockReturnValueOnce(registration.promise)
  const { notifications, showNotification, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(registerFCMDevice).toHaveBeenCalledOnce())

  notifications.permission = 'denied'
  window.dispatchEvent(new Event('focus'))
  registration.resolve()
  await flushPromises()
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(wrapper.vm.registrationState).toBe('idle')

  notifications.permission = 'granted'
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(wrapper.vm.registrationState).toBe('registered')
  expect(onMessage).toHaveBeenCalledTimes(2)

  receive('再許可後')
  await flushPromises()
  expect(showNotification).toHaveBeenCalledOnce()
})

it('バックグラウンドで通知を拒否して再許可したら復帰時に失われた購読を再登録する', async () => {
  const getSubscription = vi
    .fn<() => Promise<object | null>>()
    .mockResolvedValue({})
  const { wrapper, notifications } = await setup('granted', {
    active: {},
    pushManager: { getSubscription }
  })
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registered')
  )

  getSubscription.mockClear()
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(getSubscription).toHaveBeenCalledOnce()
  expect(getToken).toHaveBeenCalledOnce()
  expect(sentTokens()).toEqual(['token'])

  notifications.permission = 'denied'
  getSubscription.mockResolvedValue(null)
  notifications.permission = 'granted'
  getToken.mockResolvedValueOnce('new-token')

  window.dispatchEvent(new Event('focus'))
  window.dispatchEvent(new Event('online'))
  await flushPromises()

  expect(sentTokens()).toEqual(['token', 'new-token'])
  expect(onMessage).toHaveBeenCalledOnce()
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('同じタブで再ログインするとトークンの削除完了後に再登録する', async () => {
  const deletion = Promise.withResolvers<boolean>()
  deleteToken.mockReturnValueOnce(deletion.promise)
  const { store, router, worker, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(registerFCMDevice).toHaveBeenCalledOnce())

  expect(onMessage).toHaveBeenCalledOnce()
  await store.fetchMe()
  expect(getToken).toHaveBeenCalledOnce()

  await store.logout()
  expect(deleteToken).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('focus'))
  expect(wrapper.vm.registrationState).toBe('stopped')

  await store.login({ name: 'user', password: 'pass' })
  await router.replace('/settings/browser')
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )
  expect(getToken).toHaveBeenCalledOnce()

  getToken.mockResolvedValueOnce('new-token')
  deletion.resolve(true)
  await flushPromises()

  expect(sentTokens()).toEqual(['token', 'new-token'])
  expect(onMessage).toHaveBeenCalledTimes(2)
  expect(worker.register).toHaveBeenCalledOnce()
  expect(worker.addEventListener).toHaveBeenCalledOnce()
})

it('セッション失効時に購読を解除し、別ユーザーの登録開始時に購読を再開する', async () => {
  const unsubscribe = vi.fn()
  onMessage.mockReturnValueOnce(unsubscribe)
  const { store, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(onMessage).toHaveBeenCalledOnce())

  getMe.mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } })
  await store.fetchMe(false)

  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(deleteToken).toHaveBeenCalledOnce()

  const registration = Promise.withResolvers<void>()
  registerFCMDevice.mockReturnValueOnce(registration.promise)
  getToken.mockResolvedValueOnce('new-token')
  getMe.mockResolvedValue({ data: { id: 'other' } })
  await store.login({ name: 'other', password: 'pass' })
  await store.fetchMe()
  await flushPromises()

  expect(sentTokens()).toEqual(['token', 'new-token'])
  expect(onMessage).toHaveBeenCalledTimes(2)

  registration.resolve()
  await flushPromises()
  expect(onMessage).toHaveBeenCalledTimes(2)
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('起動時に別ユーザーのトークンが残っていれば削除して再取得する', async () => {
  const unsubscribe = vi.fn()
  onMessage.mockReturnValueOnce(unsubscribe)
  const deletion = Promise.withResolvers<boolean>()
  deleteToken.mockReturnValueOnce(deletion.promise)
  getToken.mockResolvedValueOnce('old-token').mockResolvedValueOnce('new-token')
  registerFCMDevice.mockRejectedValueOnce(tokenConflict)

  const { wrapper, showNotification } = await setup('granted')
  await vi.waitFor(() => expect(deleteToken).toHaveBeenCalledOnce())
  expect(getToken).toHaveBeenCalledOnce()
  expect(unsubscribe).toHaveBeenCalledOnce()

  receive('競合検出後')
  deletion.resolve(true)
  await flushPromises()
  expect(sentTokens()).toEqual(['old-token', 'new-token'])
  expect(onMessage).toHaveBeenCalledTimes(2)
  expect(showNotification).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('再取得したトークンも競合した場合は購読を解除して登録失敗とする', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  registerFCMDevice
    .mockRejectedValueOnce(tokenConflict)
    .mockRejectedValueOnce(tokenConflict)

  const { wrapper, showNotification } = await setup('granted')
  await vi.waitFor(() => expect(wrapper.vm.registrationState).toBe('failed'))

  receive('再競合後')
  await flushPromises()
  expect(registerFCMDevice).toHaveBeenCalledTimes(2)
  expect(showNotification).not.toHaveBeenCalled()
})

it('トークン競合以外の登録失敗時も通知を表示し、再試行時に購読を維持する', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  registerFCMDevice.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 400, data: { message: 'invalid token' } }
  })

  const { wrapper, showNotification } = await setup('granted')
  await vi.waitFor(() => expect(wrapper.vm.registrationState).toBe('failed'))
  receive('登録失敗中')
  await flushPromises()
  expect(deleteToken).not.toHaveBeenCalled()
  expect(showNotification).toHaveBeenCalledWith('登録失敗中', expect.anything())

  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.vm.registrationState).toBe('registered')
  expect(onMessage).toHaveBeenCalledOnce()
  expect(showNotification).toHaveBeenCalledOnce()
})

it('ログアウト時に削除できなかったトークンを別ユーザーの登録前に削除する', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  const { store, router, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(registerFCMDevice).toHaveBeenCalledOnce())

  deleteToken.mockRejectedValue(new Error('offline'))
  await store.logout()
  await flushPromises()
  expect(deleteToken).toHaveBeenCalledOnce()

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

  onTestFinished(() => {
    vi.useRealTimers()
  })

  getMe.mockResolvedValue({ data: { id: 'other' } })
  await store.login({ name: 'other', password: 'pass' })
  await router.replace('/settings/browser')
  await flushPromises()

  expect(wrapper.vm.registrationState).toBe('failed')
  expect(deleteToken).toHaveBeenCalledTimes(2)

  await vi.advanceTimersByTimeAsync(5000)
  expect(deleteToken).toHaveBeenCalledTimes(3)
  expect(getToken).toHaveBeenCalledOnce()
  expect(registerFCMDevice).toHaveBeenCalledOnce()

  deleteToken.mockResolvedValue(true)
  getToken.mockResolvedValueOnce('new-token')
  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(deleteToken).toHaveBeenCalledTimes(4)
  expect(sentTokens()).toEqual(['token', 'new-token'])
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('認証の確認中はキャッシュのユーザー情報があっても登録を開始しない', async () => {
  const db = createStoreWithMigrations('store/domain/me', storeName, 1, {})
  await set(key, { detail: { id: 'cached' } }, db)

  const response = Promise.withResolvers<{ data: { id: string } }>()
  getMe.mockReturnValue(response.promise)
  const { store, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(store.myId.value).toBe('cached'))
  window.dispatchEvent(new Event('online'))
  await flushPromises()

  expect(getToken).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('stopped')
  response.resolve({ data: { id: 'user' } })
  await vi.waitFor(() => expect(registerFCMDevice).toHaveBeenCalledOnce())
})

it('認証が切れた後は取得中のトークンを送信せず復帰時にも再登録しない', async () => {
  const token = Promise.withResolvers<string>()
  getToken.mockReturnValueOnce(token.promise)
  const { store, wrapper } = await setup('granted')
  await vi.waitFor(() => expect(getToken).toHaveBeenCalledOnce())

  getMe.mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } })
  await store.fetchMe(false)

  token.resolve('obsolete')
  window.dispatchEvent(new Event('online'))
  await flushPromises()

  expect(getToken).toHaveBeenCalledOnce()
  expect(deleteToken).toHaveBeenCalledOnce()
  expect(registerFCMDevice).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('stopped')
})

it('端末登録中に認証が切れたら購読を解除し、遅れて成功しても購読を再開しない', async () => {
  const unsubscribe = vi.fn()
  onMessage.mockReturnValueOnce(unsubscribe)
  const registration = Promise.withResolvers<void>()
  registerFCMDevice.mockReturnValueOnce(registration.promise)
  const { store, wrapper, showNotification } = await setup('granted')
  await vi.waitFor(() => expect(registerFCMDevice).toHaveBeenCalledOnce())

  getMe.mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } })
  await store.fetchMe(false)
  expect(registerFCMDevice.mock.calls[0]?.[1].signal.aborted).toBe(true)

  registration.resolve()
  await flushPromises()
  receive('失効後')
  await flushPromises()
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(onMessage).toHaveBeenCalledOnce()
  expect(showNotification).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('stopped')
})

it('設定画面でブラウザの許可変更を検知し、オンライン復帰時に登録を再試行する', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  getToken.mockRejectedValueOnce(new Error('offline'))

  const { wrapper, notifications } = await setup('default')
  await vi.waitFor(() => expect(wrapper.find('button').exists()).toBe(true))

  notifications.permission = 'granted'
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(wrapper.vm.registrationState).toBe('failed')

  window.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(sentTokens()).toEqual(['token'])
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('通知が拒否されていてもオンライン復帰時に Worker の登録を再試行する', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  const { worker } = await setup('denied', {})
  await vi.waitFor(() => expect(warn).toHaveBeenCalled())
  expect(worker.register).toHaveBeenCalledOnce()

  window.dispatchEvent(new Event('online'))
  await flushPromises()
  window.dispatchEvent(new Event('online'))
  await flushPromises()

  expect(worker.register).toHaveBeenCalledTimes(2)
  expect(getToken).not.toHaveBeenCalled()
})

it('初回インストールに失敗したら再試行で Worker を登録し直す', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())

  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const { wrapper, worker } = await setup('granted', { installing })
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )
  expect(getToken).not.toHaveBeenCalled()

  installing.state = 'redundant'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()
  expect(wrapper.vm.registrationState).toBe('failed')

  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(worker.register).toHaveBeenCalledTimes(2)
  expect(sentTokens()).toEqual(['token'])
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('初回の Worker が有効になるまで待ち、再試行前の処理を破棄する', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const { wrapper, worker } = await setup('default', { installing })
  await vi.waitFor(() => expect(wrapper.find('button').exists()).toBe(true))

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })

  await wrapper.get('button').trigger('click')
  await vi.advanceTimersByTimeAsync(15000)
  expect(wrapper.vm.registrationState).toBe('slow')

  await wrapper.get('button').trigger('click')
  installing.state = 'installed'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()
  expect(getToken).not.toHaveBeenCalled()

  installing.state = 'activated'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()

  expect(worker.register).toHaveBeenCalledOnce()
  expect(getToken).toHaveBeenCalledOnce()
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('更新版がインストール中でも既存の active な Worker を利用する', async () => {
  const registration = { active: {}, installing: new EventTarget() }
  const { wrapper } = await setup('granted', registration)
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registered')
  )

  expect(getToken).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ serviceWorkerRegistration: registration })
  )
})

it('Worker の準備中にログアウトしたら、有効化後に以前のトークンを削除する', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const registration = {
    installing,
    pushManager: { getSubscription: async () => ({}) }
  }
  const { wrapper, store } = await setup('granted', registration)
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )

  await store.logout()
  expect(deleteToken).not.toHaveBeenCalled()

  installing.state = 'activated'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()

  expect(getToken).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ serviceWorkerRegistration: registration })
  )
  expect(deleteToken).toHaveBeenCalledExactlyOnceWith(
    getToken.mock.calls[0]?.[0]
  )
  expect(onMessage).not.toHaveBeenCalled()
  expect(sentTokens()).toEqual([])
  expect(wrapper.vm.registrationState).toBe('stopped')
})

it('Worker の準備中に再ログインしても以前のトークンの削除を待って登録する', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const deletion = Promise.withResolvers<boolean>()
  deleteToken.mockReturnValueOnce(deletion.promise)
  getToken.mockResolvedValueOnce('old-token').mockResolvedValueOnce('new-token')
  const { wrapper, store } = await setup('granted', {
    installing,
    pushManager: { getSubscription: async () => ({}) }
  })
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )

  await store.logout()
  getMe.mockResolvedValue({ data: { id: 'other' } })
  await store.login({ name: 'other', password: 'pass' })
  await store.fetchMe()

  installing.state = 'activated'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()

  expect(deleteToken).toHaveBeenCalledOnce()
  expect(onMessage).not.toHaveBeenCalled()
  expect(sentTokens()).toEqual([])

  deletion.resolve(true)
  await flushPromises()

  expect(deleteToken).toHaveBeenCalledOnce()
  expect(sentTokens()).toEqual(['new-token'])
  expect(wrapper.vm.registrationState).toBe('registered')
})

it('Worker の準備中にログアウトして既存の購読がなければトークンを取得しない', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const { wrapper, store } = await setup('granted', {
    installing,
    pushManager: { getSubscription: async () => null }
  })
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )

  await store.logout()
  installing.state = 'activated'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()

  expect(getToken).not.toHaveBeenCalled()
  expect(deleteToken).not.toHaveBeenCalled()
  expect(onMessage).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('stopped')
})
