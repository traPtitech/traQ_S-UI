import { onScopeDispose, shallowReactive } from 'vue'

import { until, useEventListener } from '@vueuse/core'
import { isAxiosError } from 'axios'

export type StartupTask = {
  start: () => Promise<void>
  retry: () => Promise<void>
}

type TaskState =
  | { status: 'running' | 'done' | 'failed' }
  | {
      status: 'scheduled'
      timer: ReturnType<typeof setTimeout>
      attempt: number
    }

const MAX_RETRIES = 3

// 復旧直後に複数のクライアントから同時にリクエストが集中するのを防ぐ
const retryDelay = (attempt: number) =>
  (1000 + Math.random() * 500) * 2 ** attempt

/**
 * 起動時のタスクの実行と再試行を管理
 *
 * `start` はタスクの参照で重複を判定するため同じ処理には同じタスクを渡す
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
      await (attempt === 0 ? task.start() : task.retry())
      if (tasks.get(task) === current) tasks.set(task, { status: 'done' })
    } catch (error) {
      if (tasks.get(task) !== current) return

      const status = isAxiosError(error) ? error.response?.status : undefined
      if (status === 401 || status === 403) {
        tasks.set(task, { status: 'done' })
        return
      }

      const retryable = !status || status >= 500 || status === 408
      if (retryable && attempt < MAX_RETRIES) {
        const next = attempt + 1
        const timer = setTimeout(
          () => void run(task, next),
          retryDelay(attempt)
        )
        tasks.set(task, { status: 'scheduled', timer, attempt: next })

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
      if (state.status === 'scheduled') clearTimeout(state.timer)
      else if (state.status !== 'failed') continue

      void run(task, state.status === 'scheduled' ? state.attempt : 1)
    }
  }

  const reset = () => {
    for (const state of tasks.values()) {
      if (state.status === 'scheduled') clearTimeout(state.timer)
    }

    tasks.clear()
  }

  // ブラウザの接続判定は実際の疎通と異なるため復旧の契機にだけ使う
  useEventListener('online', retryFailed)

  onScopeDispose(reset)

  return { start, waitForCompletion, retryFailed, isFailed, reset }
}
