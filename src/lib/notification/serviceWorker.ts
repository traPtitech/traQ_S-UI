import { useEventListener } from '@vueuse/core'

import router from '/@/router'

import { type OnCanUpdate, setupUpdateToast } from './updateToast'

export type ServiceWorkerNavigateMessage = {
  type: 'navigate'
  to: string
}

export type GetServiceWorker = () => Promise<ServiceWorkerRegistration>

const waitForActivation = (registration: ServiceWorkerRegistration) => {
  if (registration.active) return

  // register() の解決後でも、初回の precache が失敗すると Worker は redundant になる
  const worker = registration.installing ?? registration.waiting
  if (!worker) throw new Error('No service worker to activate')

  return new Promise<void>((resolve, reject) => {
    const onStateChange = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return

      worker.removeEventListener('statechange', onStateChange)

      if (worker.state === 'activated') {
        resolve()
      } else {
        reject(new Error('Service worker installation failed'))
      }
    }

    worker.addEventListener('statechange', onStateChange)
    onStateChange()
  })
}

export const setupServiceWorker = (
  onCanUpdate: OnCanUpdate
): GetServiceWorker | undefined => {
  if (import.meta.env.DEV || !navigator.serviceWorker) return

  navigator.serviceWorker.addEventListener(
    'message',
    ({ data }: MessageEvent<ServiceWorkerNavigateMessage>) => {
      if (data.type === 'navigate') {
        // 同じ場所に移動しようとした際のエラーを消す
        // eslint-disable-next-line @typescript-eslint/no-empty-function
        router.push(data.to).catch(() => {})
      }
    }
  )

  const registerWorker = async () => {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/'
    })

    setupUpdateToast(registration, onCanUpdate)
    await waitForActivation(registration)
    return registration
  }

  let worker: Promise<ServiceWorkerRegistration> | undefined

  const getWorker = () => {
    worker ??= registerWorker().catch(error => {
      worker = undefined
      throw error
    })
    return worker
  }

  // アプリの更新確認は認証や通知権限に依存しない
  const ensureWorker = () => {
    getWorker().catch(error => {
      // eslint-disable-next-line no-console
      console.warn('[Service Worker] registration failed', error)
    })
  }

  useEventListener(window, 'online', ensureWorker)
  ensureWorker()

  return getWorker
}
