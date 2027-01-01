import { onActivated, onDeactivated, onWatcherCleanup, ref, watch } from 'vue'

import { isNavigating } from '/@/router'
import { sessionInvalidated, useMeStore } from '/@/store/domain/me'

const useLoginCheck = (
  applyResult: (isLoggedIn: boolean) => void,
  pageKey?: () => string
) => {
  const { fetchMe } = useMeStore()
  const active = ref(true)
  const pendingResult = ref<boolean>()

  onActivated(() => {
    active.value = true
  })

  onDeactivated(() => {
    active.value = false
  })

  watch(
    [active, () => pageKey?.()],
    async ([isActive]) => {
      if (!isActive) return

      let stale = false

      onWatcherCleanup(() => {
        stale = true
        pendingResult.value = undefined
      })

      const result = await fetchMe(false)
      if (stale || result === sessionInvalidated) return

      pendingResult.value = result !== undefined
    },
    { immediate: true }
  )

  watch([pendingResult, isNavigating], ([isLoggedIn, navigating]) => {
    if (!active.value || navigating || isLoggedIn === undefined) return

    // 自動リダイレクトが失敗しても同じ認証結果を再適用しないようにする。
    pendingResult.value = undefined
    applyResult(isLoggedIn)
  })
}

export default useLoginCheck
