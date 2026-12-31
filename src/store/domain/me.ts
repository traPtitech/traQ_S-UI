import type { MyUserDetail, PostLoginRequest } from '@traptitech/traq'

import { computed, ref, shallowRef, toRefs } from 'vue'
import { useRouter } from 'vue-router'

import { isAxiosError } from 'axios'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue from '/@/composables/storage/useIndexedDbValue'
import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { wait } from '/@/lib/basic/timer'
import { telemetry } from '/@/lib/telemetry'
import { ws, wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { UserId } from '/@/types/entity-ids'

export const sessionInvalidated = Symbol('sessionInvalidated')

export type IDBState = {
  detail: Readonly<MyUserDetail> | undefined
}

const useMeStorePinia = defineStore('domain/me', () => {
  const initialValue: IDBState = {
    detail: undefined
  }
  const router = useRouter()

  const [state, , restore] = useIndexedDbValue(
    'store/domain/me',
    1,
    {},
    initialValue
  )

  const restored = restore.catch(() => undefined)
  const myId = computed(() => state.detail?.id)

  // IndexedDB の復元だけでは現在のセッションを確認できない
  const authenticatedUserId = ref<UserId>()
  let hasTrackedAppStart = false

  const retrying = ref(false)
  const pendingLogout = shallowRef<Promise<void>>()
  const isLoggingOut = computed(() => pendingLogout.value !== undefined)

  let session = 0
  let refreshRequested = false

  const invalidateSession = () => {
    session++
    retrying.value = false
    refreshRequested = false
  }

  const login = async (credentials: PostLoginRequest) => {
    await apis.login(undefined, credentials)
    authenticatedUserId.value = undefined
    invalidateSession()
  }

  const loadMe = async (currentSession: number) => {
    let delay = 1000

    while (currentSession === session) {
      try {
        refreshRequested = false
        const { data } = await apis.getMe({ timeout: 10000 })
        return data
      } catch (error) {
        if (currentSession !== session) return

        const status = isAxiosError(error) ? error.response?.status : undefined
        if (status === 401) return

        if (
          !isAxiosError(error) ||
          (status !== undefined &&
            status < 500 &&
            status !== 408 &&
            status !== 429)
        ) {
          // eslint-disable-next-line no-console
          console.error(new Error('Failed to fetchMe', { cause: error }))
          return
        }

        retrying.value = true
        await wait(delay)
        delay = Math.min(delay * 2, 10000)
      }
    }
  }

  // 初期表示と WS 復旧時の取得が重なってもリトライは一本にまとめる
  const requestMe = createSingleflight(async (currentSession: number) => {
    try {
      let data: MyUserDetail | undefined

      do {
        data = await loadMe(currentSession)

        // 遅れて完了した IndexedDB の復元で最新の認証結果が上書きされるのを防ぐ
        await restored
        if (currentSession !== session) return
      } while (refreshRequested && data)

      state.detail = data
      authenticatedUserId.value = data?.id

      if (data && !hasTrackedAppStart) {
        hasTrackedAppStart = true
        void telemetry.trackAppStarted()
      }

      return data
    } finally {
      if (currentSession === session) retrying.value = false
    }
  })

  const fetchMe = async (
    riseAuthError = true
  ): Promise<MyUserDetail | undefined | typeof sessionInvalidated> => {
    // ユーザー情報を破棄した後は、遷移先のログイン画面から認証を確認できるようにする
    if (isLoggingOut.value && state.detail) return sessionInvalidated

    const currentSession = session
    const [data] = await requestMe(currentSession)

    if (currentSession !== session) return sessionInvalidated

    if (!data && riseAuthError) {
      router.push('/login')
    }

    return data
  }

  const performLogout = async (allSession: boolean) => {
    invalidateSession()
    await apis.logout(undefined, allSession)

    authenticatedUserId.value = undefined
    ws.disconnect()
    await restored
    state.detail = undefined

    await router.push('/login')
  }

  const logout = ({ allSession = false }: { allSession?: boolean } = {}) => {
    pendingLogout.value ??= performLogout(allSession).finally(() => {
      pendingLogout.value = undefined
    })

    return pendingLogout.value
  }

  const onUserUpdated = (userId: UserId) => {
    if (myId.value !== userId) return

    refreshRequested = true
    fetchMe()
  }

  wsListener.on('USER_UPDATED', ({ id }) => {
    onUserUpdated(id)
  })

  wsListener.on('USER_ICON_UPDATED', ({ id }) => {
    onUserUpdated(id)
  })

  wsListener.on('reconnect', () => {
    fetchMe()
  })

  return {
    ...toRefs(state),
    myId,
    authenticatedUserId,
    retrying,
    isLoggingOut,
    fetchMe,
    login,
    logout
  }
})

export const useMeStore = convertToRefsStore(useMeStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMeStorePinia, import.meta.hot))
}
