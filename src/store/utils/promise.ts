import type { Ref } from 'vue'
import { watch } from 'vue'

import { isObjectAndHasKey } from '/@/lib/basic/object'

// ログアウト前に保持した参照からも、現在のセッションの取得を待つ。
export const useTrueChangedPromise = (r: Ref<boolean>): PromiseLike<void> => {
  let resolveReady: () => void
  let ready = Promise.resolve()

  watch(
    r,
    value => {
      if (value) {
        resolveReady?.()
      } else {
        ready = new Promise<void>(resolve => {
          resolveReady = resolve
        })
      }
    },
    { immediate: true, flush: 'sync' }
  )

  return { then: (resolve, reject) => ready.then(resolve, reject) }
}

export const isPromiseLike = (x: unknown): x is PromiseLike<unknown> => {
  if (!isObjectAndHasKey(x, 'then')) return false
  return typeof x.then === 'function'
}
