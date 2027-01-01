import { createMemoryHistory, createRouter } from 'vue-router'

import { flushPromises } from '@vue/test-utils'

import { setupNotificationNavigation } from '/@/lib/notification/navigation'

const destination = '/channels/notification'

const setup = () => {
  const worker = new EventTarget()
  vi.stubEnv('DEV', false)
  vi.stubGlobal('navigator', { serviceWorker: worker })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/settings', component: { render: () => null } },
      { path: '/channels/:channel', component: { render: () => null } }
    ]
  })

  setupNotificationNavigation(router)

  const receive = (data: unknown) => {
    worker.dispatchEvent(new MessageEvent('message', { data }))
  }

  const notify = () => receive({ type: 'navigate', to: destination })

  return { router, receive, notify }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('起動前に届いた通知は初回遷移の完了を待って開く', async () => {
  const { router, notify } = setup()
  const push = vi.spyOn(router, 'push')

  notify()
  await flushPromises()
  expect(push).not.toHaveBeenCalled()

  await router.replace('/settings')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(destination)
})

it('初回遷移の完了後に届いた通知を開く', async () => {
  const { router, notify } = setup()
  await router.replace('/settings')

  notify()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(destination)
})

it.each(['前', '後'])('初回遷移の失敗%sに届いた通知を開く', async timing => {
  const { router, notify } = setup()
  const error = new Error('Failed to load settings')
  router.onError(vi.fn())
  router.beforeResolve(to => {
    if (to.path === '/settings') throw error
  })

  if (timing === '前') notify()
  await expect(router.replace('/settings')).rejects.toBe(error)
  if (timing === '後') notify()

  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(destination)
})

it('通知先を指定するメッセージ以外は無視する', async () => {
  const { router, receive } = setup()
  await router.replace('/settings')
  const push = vi.spyOn(router, 'push')

  receive(null)
  receive({ type: 'other', to: destination })
  receive({ type: 'navigate', to: 123 })
  await flushPromises()

  expect(push).not.toHaveBeenCalled()
})
