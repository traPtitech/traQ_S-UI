import { onActivated, onBeforeMount, ref } from 'vue'

import { startNotificationSession } from '/@/lib/notification/notification'
import { setupWebSocket } from '/@/lib/websocket'
import router, { RouteName } from '/@/router'
import { sessionInvalidated, useMeStore } from '/@/store/domain/me'

/**
 * @param afterCheck ログイン確認後、ログインしていたら実行される
 */
const useLoginCheck = (afterCheck?: () => void) => {
  const { fetchMe } = useMeStore()
  const isLoginCheckDone = ref(false)

  const hook = async () => {
    // 不整合の防止のため常にリクエストを送る
    const result = await fetchMe(false)
    if (result === sessionInvalidated) return

    if (!result) {
      router.replace({
        name: RouteName.Login,
        query: { redirect: `${location.pathname}${location.search}` }
      })
    } else {
      startNotificationSession(result.id)
      await setupWebSocket()

      afterCheck?.()
    }

    isLoginCheckDone.value = true
  }

  onBeforeMount(hook)
  onActivated(hook)

  return { isLoginCheckDone }
}

export default useLoginCheck
