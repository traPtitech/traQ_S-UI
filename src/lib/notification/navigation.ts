import type { Router } from 'vue-router'

export type ServiceWorkerNavigateMessage = {
  type: 'navigate'
  to: string
}

export const setupNotificationNavigation = (router: Router) => {
  if (import.meta.env.DEV || !navigator.serviceWorker) return

  // 初回遷移の失敗後に isReady() を呼ぶと次の遷移を待ち続けるため、起動時の Promise を共有する。
  const initialNavigation = router.isReady().catch(() => undefined)

  navigator.serviceWorker.addEventListener(
    'message',
    ({ data }: MessageEvent<ServiceWorkerNavigateMessage>) => {
      if (data?.type !== 'navigate' || typeof data.to !== 'string') return

      initialNavigation.then(() => router.push(data.to)).catch(() => undefined)
    }
  )
}
