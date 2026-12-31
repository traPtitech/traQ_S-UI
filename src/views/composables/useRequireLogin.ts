import { ref } from 'vue'

import { setupWebSocket } from '/@/lib/websocket'
import router, { RouteName } from '/@/router'

import useLoginCheck from './useLoginCheck'

/**
 * @param afterCheck ログイン確認後、ログインしていたら実行される
 */
const useRequireLogin = (afterCheck?: () => void) => {
  const isLoginCheckDone = ref(false)

  useLoginCheck(async isLoggedIn => {
    if (!isLoggedIn) {
      router.replace({
        name: RouteName.Login,
        query: { redirect: `${location.pathname}${location.search}` }
      })

      return
    }

    await setupWebSocket()
    afterCheck?.()
    isLoginCheckDone.value = true
  })

  return { isLoginCheckDone }
}

export default useRequireLogin
