const BATCH_DELAY = 300
const SYNC_FAILURE_INTERVAL = 3000

/**
 * 未読一覧の再照合を最初の要求から一定時間でまとめて実行
 *
 * 新着が続いても照合が先送りされないよう最初の期限を維持
 * 判定に必要な同期が失敗し続ける間は新着ごとの一覧取得を避けるため間隔を延ばす
 */
export const createUnreadReconciler = (reload: () => Promise<void>) => {
  let previous = Promise.resolve()
  let scheduled:
    { at: number; timer: ReturnType<typeof setTimeout> } | undefined
  let nextRecovery = 0

  const reconcile = (reason?: 'syncFailed') => {
    const now = Date.now()
    const earliest = reason === 'syncFailed' ? nextRecovery : 0
    const at = Math.max(now + BATCH_DELAY, earliest)
    if (scheduled && scheduled.at <= at) return
    if (scheduled) clearTimeout(scheduled.timer)

    const timer = setTimeout(async () => {
      // 通信が遅いときに後続の照合が先行する応答を無効化し続けるのを防ぐ
      await previous
      if (scheduled?.timer !== timer) return

      scheduled = undefined
      nextRecovery = Date.now() + SYNC_FAILURE_INTERVAL
      // eslint-disable-next-line no-console
      previous = reload().catch(console.error)
    }, at - now)

    scheduled = { at, timer }
  }

  const cancel = () => {
    if (scheduled) clearTimeout(scheduled.timer)
    previous = Promise.resolve()
    scheduled = undefined
    nextRecovery = 0
  }

  return Object.assign(reconcile, { cancel })
}
