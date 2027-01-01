import { onScopeDispose, ref, watch } from 'vue'

import {
  type RefreshOptions,
  createRefreshController
} from '/@/lib/basic/refreshController'
import { type ScheduledRetry, scheduleRetry } from '/@/lib/basic/scheduleRetry'

import type { ResourceEventOptions } from './useResourceEvents'
import { useResourceEvents } from './useResourceEvents'

type ResourceOptions<T, Changes> = ResourceEventOptions &
  RefreshOptions<T, Changes> & {
    /** 再接続前のデータが使えない場合に `ready` で `available` を下げて取得をやり直す */
    restartOnReady?: boolean
    clear: () => void
  }

/**
 * ストアの初回取得と WebSocket による再同期を管理
 *
 * 初回取得は利用側が `ensure` または `refresh` で開始
 * 以降はリセットまで WebSocket の通知に応じて再取得
 */
export const useResource = <T, Changes = undefined>(
  options: ResourceOptions<T, Changes>
) => {
  const available = ref(false)
  let requested = false
  let initial = Promise.withResolvers<void>()

  let waiting: PromiseWithResolvers<void> | undefined

  const waitForAvailable = () => {
    if (available.value) return Promise.resolve()
    waiting ??= Promise.withResolvers<void>()

    return waiting.promise
  }

  watch(
    available,
    value => {
      if (!value) return
      waiting?.resolve()
      waiting = undefined
      initial.resolve()
    },
    { flush: 'sync' }
  )

  const waitForAttempt = () =>
    available.value ? Promise.resolve() : initial.promise

  const controller = createRefreshController<T, Changes>(options, {
    onApplied: () => {
      available.value = true
    },
    onSettled: () => initial.resolve()
  })

  const waitForCurrentSync = async () => {
    if (!available.value) await waitForAttempt()

    await controller.waitForCurrentSync()
  }

  let recovery: { retry?: ScheduledRetry } | undefined

  const cancelRecovery = () => {
    recovery?.retry?.cancel()
    recovery = undefined
  }

  const refresh = () => {
    requested = true
    // 起動タスクが再同期に合流した場合も再試行は呼び出し元に任せる
    cancelRecovery()

    return controller.refresh()
  }

  const ensure = () => {
    requested = true
    return available.value ? Promise.resolve() : refresh()
  }

  // 失敗した同期結果を次の取得まで残して待機中の未読判定を再照合に回す
  const sync = (start: () => Promise<void>, attempt = 0): Promise<void> => {
    if (controller.running) return start()

    cancelRecovery()
    const current: { retry?: ScheduledRetry } = {}
    recovery = current

    const request = start()
    void request.catch(error => {
      if (recovery !== current) return

      current.retry = scheduleRetry(error, attempt, next => {
        void sync(controller.refresh, next)
      })

      if (!current.retry && attempt > 0) {
        // eslint-disable-next-line no-console
        console.error(error)
      }
    })

    return request
  }

  const refreshAfterChange = () => {
    requested = true
    return sync(controller.invalidate)
  }

  const schedule = (run: () => Promise<void>) => {
    if (!requested) return

    // 共有中のリクエストのエラーは開始元で扱う
    const shared = controller.running
    const request = sync(run)
    // eslint-disable-next-line no-console
    if (!shared) void request.catch(console.error)
  }

  const synchronize = () => {
    if (requested && options.restartOnReady) {
      controller.reset()
      available.value = false
    }

    schedule(controller.queueRefresh)
  }

  const onChange = () => schedule(controller.invalidate)

  const stop = () => {
    cancelRecovery()
    controller.reset()
  }

  const reset = () => {
    stop()
    initial.resolve()
    initial = Promise.withResolvers<void>()
    requested = false
    available.value = false
    options.clear()
  }

  useResourceEvents(options, { onReady: synchronize, onChange, onReset: reset })
  onScopeDispose(stop)

  return {
    available,
    get running() {
      return controller.running
    },
    /** 利用可能なデータがあれば即座に完了 */
    ensure,
    /** 再取得を要求し進行中の取得があれば合流 */
    refresh,
    /** 更新通知などで古くなった応答を破棄して再取得 */
    refreshAfterChange,
    replace: (value: T) => {
      cancelRecovery()
      controller.replace(value)
    },
    /**
     * データが利用可能になるまで待機
     *
     * 取得は別途 `ensure` などで開始
     * 認証前からの待機を引き継ぐため取得失敗やセッションのリセット後も待機を継続
     */
    waitForAvailable,
    /**
     * 初回取得の成功または失敗が確定するまで待機
     *
     * 一覧の取得失敗時にも個別取得へ進みたい場合に使う
     * リセットでも待機が解けるため再開時にリクエストの有効性を確認
     */
    waitForAttempt,
    /**
     * 初回取得や進行中の再同期の完了を待つ
     *
     * 古いデータだけでは判断できない場合に使う
     * 直近の同期に失敗していればキャッシュが利用可能でもエラーを返す
     */
    waitForCurrentSync,
    get buffer() {
      return controller.buffer
    }
  }
}
