import { isAxiosError } from 'axios'

const MAX_RETRIES = 3

export type ScheduledRetry = {
  cancel: () => void
  retry: () => void
}

/**
 * 一時的な取得失敗の再試行を最大3回まで指数バックオフで予約
 *
 * 復旧直後に複数のクライアントからリクエストが集中するのを防ぐため待ち時間を分散
 * 接続の復旧時には `retry` で予約を繰り上げられる
 */
export const scheduleRetry = (
  error: unknown,
  attempt: number,
  run: (attempt: number) => void
): ScheduledRetry | undefined => {
  const status = isAxiosError(error) ? error.response?.status : undefined
  const retryable = !status || status >= 500 || status === 408
  if (!retryable || attempt >= MAX_RETRIES) return

  const delay = (1000 + Math.random() * 500) * 2 ** attempt
  const timer = setTimeout(() => run(attempt + 1), delay)
  const cancel = () => clearTimeout(timer)
  const retry = () => {
    cancel()
    run(attempt + 1)
  }

  return { cancel, retry }
}
