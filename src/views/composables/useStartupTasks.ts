import { onScopeDispose, shallowReactive } from 'vue'

import { until, useEventListener } from '@vueuse/core'
import { isAxiosError } from 'axios'

import { type ScheduledRetry, scheduleRetry } from '/@/lib/basic/scheduleRetry'

type StartupResource = {
  ensure: () => Promise<void>
  refresh: () => Promise<void>
}

type StartupTask = StartupResource | (() => Promise<void>)

type TaskState =
  | { status: 'running' | 'done' | 'failed' }
  | ({ status: 'scheduled' } & ScheduledRetry)

const execute = (task: StartupTask, attempt: number) => {
  if (typeof task === 'function') return task()

  return attempt === 0 ? task.ensure() : task.refresh()
}

/**
 * 起動時のタスクの実行と再試行を管理
 *
 * `start` はタスクの参照で重複を判定するため同じ処理には同じタスクを渡す
 * リソースの再試行はキャッシュが利用可能でも最新のデータを得るため `refresh` を使用
 * 一時的な失敗は待ち時間を延ばしながら最大3回再試行
 * `retryFailed` は失敗した処理と再試行を予約済みの処理を直ちに実行
 */
export const useStartupTasks = () => {
  const tasks = shallowReactive(new Map<StartupTask, TaskState>())

  const isFailed = (task: StartupTask) => tasks.get(task)?.status === 'failed'

  const run = async (task: StartupTask, attempt: number) => {
    const current: TaskState = { status: 'running' }
    tasks.set(task, current)

    try {
      await execute(task, attempt)
      if (tasks.get(task) === current) tasks.set(task, { status: 'done' })
    } catch (error) {
      if (tasks.get(task) !== current) return

      const status = isAxiosError(error) ? error.response?.status : undefined
      if (status === 401 || status === 403) {
        tasks.set(task, { status: 'done' })
        return
      }

      const retry = scheduleRetry(error, attempt, next => void run(task, next))
      if (retry) {
        tasks.set(task, { status: 'scheduled', ...retry })

        return
      }

      // eslint-disable-next-line no-console
      console.error(error)
      tasks.set(task, { status: 'failed' })
    }
  }

  const start = (batch: StartupTask[]) => {
    for (const task of batch) {
      if (!tasks.has(task)) void run(task, 0)
    }
  }

  const waitForCompletion = async (task: StartupTask) => {
    await until(() => tasks.get(task)?.status).toMatch(
      status => status === undefined || status === 'done',
      { flush: 'sync' }
    )
  }

  const retryFailed = () => {
    for (const [task, state] of tasks) {
      if (state.status === 'scheduled') state.retry()
      else if (state.status === 'failed') void run(task, 1)
    }
  }

  const reset = () => {
    for (const state of tasks.values()) {
      if (state.status === 'scheduled') state.cancel()
    }

    tasks.clear()
  }

  // ブラウザの接続判定は実際の疎通と異なるため復旧の契機にだけ使う
  useEventListener('online', retryFailed)

  onScopeDispose(reset)

  return { start, waitForCompletion, retryFailed, isFailed, reset }
}
