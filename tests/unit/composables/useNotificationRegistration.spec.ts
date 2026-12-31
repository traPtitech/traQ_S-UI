import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { flushPromises, mount } from '@vue/test-utils'
import { set } from 'idb-keyval'
import { createPinia, disposePinia } from 'pinia'

import NotificationState from '/@/components/Settings/BrowserTab/NotificationState.vue'
import { key, storeName } from '/@/composables/storage/useIndexedDbValue'
import { provideNotificationRegistration } from '/@/composables/useNotificationRegistration'
import { createStoreWithMigrations } from '/@/lib/storage/indexedDb'
import { RouteName } from '/@/router'
import { useMeStore } from '/@/store/domain/me'
import SettingsPage from '/@/views/SettingsPage.vue'

const { getMe, registerFCMDevice, getToken, deleteToken, onMessage } =
  vi.hoisted(() => ({
    getMe: vi.fn(),
    registerFCMDevice: vi.fn(),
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
  setupWebSocket: vi.fn()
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
  } = { active: {} }
) => {
  const notifications = {
    permission,
    requestPermission: vi.fn(async () => (notifications.permission = 'granted'))
  }
  const worker = {
    register: vi
      .fn()
      .mockResolvedValueOnce(initialWorker)
      .mockResolvedValue({ active: {} }),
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
  return { wrapper, store, router, worker, notifications }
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

  expect(registerFCMDevice).toHaveBeenCalledExactlyOnceWith({ token: 'token' })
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
  expect(registerFCMDevice).toHaveBeenCalledExactlyOnceWith({ token: 'token' })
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

  expect(registerFCMDevice).toHaveBeenCalledTimes(2)
  expect(registerFCMDevice).toHaveBeenLastCalledWith({ token: 'new-token' })
  expect(onMessage).toHaveBeenCalledOnce()
  expect(worker.register).toHaveBeenCalledOnce()
  expect(worker.addEventListener).toHaveBeenCalledOnce()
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
  expect(deleteToken).not.toHaveBeenCalled()
  expect(registerFCMDevice).not.toHaveBeenCalled()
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
  expect(registerFCMDevice).toHaveBeenCalledExactlyOnceWith({ token: 'token' })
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
  expect(registerFCMDevice).toHaveBeenCalledExactlyOnceWith({ token: 'token' })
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

it('Worker の有効化を待つ間にログアウトするとトークン取得を開始しない', async () => {
  const installing = Object.assign(new EventTarget(), { state: 'installing' })
  const { wrapper, store } = await setup('granted', { installing })
  await vi.waitFor(() =>
    expect(wrapper.vm.registrationState).toBe('registering')
  )

  await store.logout()
  installing.state = 'activated'
  installing.dispatchEvent(new Event('statechange'))
  await flushPromises()

  expect(getToken).not.toHaveBeenCalled()
  expect(onMessage).not.toHaveBeenCalled()
  expect(wrapper.vm.registrationState).toBe('stopped')
})
