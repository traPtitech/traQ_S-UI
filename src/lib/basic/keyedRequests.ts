import { shallowReactive } from 'vue'

type RequestOptions<Key, Value> = {
  load: (key: Key, isCurrent: () => boolean) => Promise<Value>
  onSuccess?: (value: Value, key: Key) => void
}

/**
 * キーごとに進行中のリクエストを共有し、最新の取得結果を返す
 *
 * - `get` は進行中の取得に合流
 * - `refresh` は先行する呼び出し元も含めて新しい取得の結果に切り替え
 * - `invalidate` と `clear` で無効になった取得は `undefined` で解決
 */
export const createKeyedRequests = <Key, Value>({
  load,
  onSuccess
}: RequestOptions<Key, Value>) => {
  const requests = shallowReactive(
    new Map<Key, PromiseWithResolvers<Value | undefined>>()
  )

  const refresh = (key: Key) => {
    const request = Promise.withResolvers<Value | undefined>()
    const isCurrent = () => requests.get(key) === request

    requests.get(key)?.resolve(request.promise)
    requests.set(key, request)

    const run = async () => {
      try {
        const value = await load(key, isCurrent)
        if (!isCurrent()) return

        onSuccess?.(value, key)
        request.resolve(value)
      } catch (error) {
        if (isCurrent()) request.reject(error)
      } finally {
        if (isCurrent()) requests.delete(key)
      }
    }

    void run()

    return request.promise
  }

  const get = (key: Key) => requests.get(key)?.promise ?? refresh(key)

  const invalidate = (key: Key) => {
    requests.get(key)?.resolve(undefined)
    requests.delete(key)
  }

  const capturePending = () => {
    const before = new Map(requests)
    const includes = (key: Key) =>
      before.has(key) && before.get(key) === requests.get(key)

    const forEach = (run: (key: Key) => void) => {
      for (const key of before.keys()) {
        if (includes(key)) run(key)
      }
    }

    return { includes, forEach }
  }

  const waitForPending = async () => {
    await Promise.allSettled(
      [...requests.values()].map(request => request.promise)
    )
  }

  const clear = () => {
    for (const key of requests.keys()) invalidate(key)
  }

  return {
    get,
    refresh,
    invalidate,
    clear,
    /**
     * 呼び出し時点で進行中のリクエストを記録
     *
     * `includes` と `forEach` の対象は同じリクエストが今も進行中のキーに限る
     */
    capturePending,
    /** 呼び出し時点で進行中の取得がそれぞれ成功・失敗・無効化のいずれかに至るまで待機 */
    waitForPending,
    has: (key: Key) => requests.has(key)
  }
}
