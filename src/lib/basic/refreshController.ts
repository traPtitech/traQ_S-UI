type Next = 'none' | 'refresh' | 'invalidate'

type Request<Changes> = {
  result: PromiseWithResolvers<void>
  next: Next
  buffer?: Changes
}

export type RefreshOptions<T, Changes> = {
  load: (isCurrent: () => boolean) => Promise<T>
} & (
  | { createBuffer?: never; apply: (value: T) => void }
  | { createBuffer: () => Changes; apply: (value: T, changes: Changes) => void }
)

/**
 * 同じデータへの再取得要求をまとめて直列化
 *
 * 進行中の取得と予約した再取得で Promise を共有し最後の試行結果を返す
 */
export const createRefreshController = <T, Changes = undefined>(
  options: RefreshOptions<T, Changes>,
  hooks?: { onApplied: () => void; onSettled: () => void }
) => {
  let current: Request<Changes> | undefined
  let latest = Promise.resolve()

  const prepare = (request?: Request<Changes>) => {
    if (!options.createBuffer) return options.apply

    const changes = options.createBuffer()
    if (request) request.buffer = changes

    return (value: T) => options.apply(value, changes)
  }

  const run = async (request: Request<Changes>) => {
    const isCurrent = () => current === request
    const invalidated = () => !isCurrent() || request.next === 'invalidate'
    const attempt = async () => {
      const apply = prepare(request)
      const data = await options.load(isCurrent)
      if (invalidated()) return

      request.buffer = undefined
      apply(data)
      if (!invalidated()) hooks?.onApplied()
    }

    try {
      do {
        request.next = 'none'

        try {
          await attempt()
        } catch (error) {
          if (isCurrent() && request.next === 'none') throw error
        }
      } while (isCurrent() && request.next !== 'none')
    } finally {
      if (isCurrent()) {
        current = undefined
        hooks?.onSettled()
      }
    }
  }

  const refresh = () => {
    if (current) return current.result.promise

    const result = Promise.withResolvers<void>()
    latest = result.promise
    current = { result, next: 'none' }
    void run(current).then(result.resolve, result.reject)

    return result.promise
  }

  const queueRefresh = () => {
    if (current?.next === 'none') current.next = 'refresh'
    return refresh()
  }

  const invalidate = () => {
    if (current) current.next = 'invalidate'
    return refresh()
  }

  const reset = () => {
    current?.result.resolve()
    current = undefined
    latest = Promise.resolve()
  }

  const restart = () => {
    reset()

    return refresh()
  }

  const replace = (value: T) => {
    reset()
    prepare()(value)
    hooks?.onApplied()
  }

  return {
    /** 進行中の取得があれば合流 */
    refresh,
    /** 再接続時などに今の応答も反映した上でもう一度取得 */
    queueRefresh,
    /** 古い応答を破棄して再取得するため `queueRefresh` の予約より優先 */
    invalidate,
    reset,
    /** 表示条件が変わったときに進行中の取得を切り離して直ちに再取得 */
    restart,
    /** 進行中の取得を切り離して外部から届いたデータを即座に反映 */
    replace,
    /**
     * 予約済みの再取得を含む直近の同期結果を返す
     *
     * 本文の取得が遅れた場合も同期失敗を判別できるよう次の取得まで結果を保持
     */
    waitForCurrentSync: () => latest,
    get running() {
      return !!current
    },
    /**
     * 取得中の変更を応答に反映するためのバッファ
     *
     * `createBuffer` で試行ごとに作成して応答と一緒に `apply` へ渡す
     */
    get buffer() {
      return current?.buffer
    }
  }
}
