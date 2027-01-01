import { onScopeDispose, watch } from 'vue'

import { wsListener } from '/@/lib/websocket'
import { useMeStore } from '/@/store/domain/me'

import useRequireLogin from './useRequireLogin'
import type { useStartupTasks } from './useStartupTasks'

/** ログイン中のアカウントごとに画面の初期取得と再接続時の再試行を管理 */
export const useStartupSession = (
  { retryFailed, reset }: ReturnType<typeof useStartupTasks>,
  start: () => void | (() => void)
) => {
  const { authenticatedUserId } = useMeStore()
  let cleanup: (() => void) | undefined

  const initialize = () => {
    if (cleanup) return

    wsListener.on('ready', retryFailed)
    const stop = start()
    cleanup = () => {
      wsListener.off('ready', retryFailed)
      stop?.()
      reset()
    }
  }

  watch(
    authenticatedUserId,
    (userId, previous) => {
      if (!cleanup) return

      cleanup()
      cleanup = undefined

      // 別タブでのアカウント切り替えに追従するため再初期化
      if (previous && userId) initialize()
    },
    { flush: 'sync' }
  )

  onScopeDispose(() => cleanup?.())
  useRequireLogin(initialize)
}
