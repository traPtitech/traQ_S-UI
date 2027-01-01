import { ref } from 'vue'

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

    afterCheck?.()
    isLoginCheckDone.value = true
  })

  return { isLoginCheckDone }
}

export default useRequireLogin
