import { ref } from 'vue'

import { setupWebSocket } from '/@/lib/websocket'
import router, { RouteName } from '/@/router'

import useLoginCheck from './useLoginCheck'

/**
 * @param afterCheck ログイン確認後、ログインしていたら実行される
 */
const useRequireLogin = (afterCheck?: () => void) => {
  const isLoginCheckDone = ref(false)

  useLoginCheck(isLoggedIn => {
    if (!isLoggedIn) {
      router.replace({
        name: RouteName.Login,
        query: { redirect: `${location.pathname}${location.search}` }
      })

      return
    }

    // eslint-disable-next-line no-console
    void setupWebSocket().catch(console.error)

    afterCheck?.()
    isLoginCheckDone.value = true
  })

  return { isLoginCheckDone }
}

export default useRequireLogin
