import type { Ref } from 'vue'
import { onScopeDispose } from 'vue'

import { wsListener } from '/@/lib/websocket'
import type { WebSocketEvent } from '/@/lib/websocket/events'

type SnapshotOptions<T> = {
  fetched: Ref<boolean>
  load: () => Promise<T>
  apply: (data: T) => void
  clear: () => void
  syncOnReady?: boolean
  refreshOn?: (keyof WebSocketEvent)[]
  changes?: (keyof WebSocketEvent)[]
}

/** 初回取得を要求した一覧だけ接続ごとに最新の状態を取り直す */
export const useSyncedSnapshot = <T>({
  fetched,
  load,
  apply,
  clear,
  syncOnReady = true,
  refreshOn = [],
  changes = []
}: SnapshotOptions<T>) => {
  let requested = false
  let pending: Promise<void> | undefined
  let session = 0
  let refresh = false
  let changed = false

  const run = async (current: number) => {
    try {
      do {
        refresh = false
        changed = false

        try {
          const data = await load()
          if (current !== session) return
          if (changed) continue

          apply(data)
          fetched.value = true
        } catch (error) {
          if (current !== session) return
          if (!refresh) throw error
        }
      } while (current === session && refresh)
    } finally {
      if (current === session) pending = undefined
    }
  }

  const fetch = ({ ignoreCache = false } = {}) => {
    requested = true
    if (!ignoreCache && fetched.value) return Promise.resolve()

    if (pending) return pending

    pending = run(session)

    return pending
  }

  const synchronize = () => {
    if (!requested) return

    if (pending) {
      refresh = true

      return
    }

    // eslint-disable-next-line no-console
    void fetch({ ignoreCache: true }).catch(console.error)
  }

  const invalidate = (event: string) => {
    const needsRefresh = refreshOn.some(type => type === event)

    if (pending && (needsRefresh || changes.some(type => type === event))) {
      changed = true
      refresh = true
    } else if (needsRefresh) {
      synchronize()
    }
  }

  const reset = () => {
    session++
    pending = undefined
    requested = false
    fetched.value = false
    clear()
  }

  if (syncOnReady) wsListener.on('ready', synchronize)
  wsListener.on('reset', reset)

  if (changes.length || refreshOn.length) wsListener.on('*', invalidate)

  onScopeDispose(() => {
    session++
    if (syncOnReady) wsListener.off('ready', synchronize)
    wsListener.off('reset', reset)

    if (changes.length || refreshOn.length) wsListener.off('*', invalidate)
  })

  return fetch
}
