import type { MyUserDetail } from '@traptitech/traq'

import { computed, ref, toRefs } from 'vue'
import { useRouter } from 'vue-router'

import { isAxiosError } from 'axios'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue from '/@/composables/storage/useIndexedDbValue'
import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { wait } from '/@/lib/basic/timer'
import { deleteToken } from '/@/lib/notification/notification'
import { telemetry } from '/@/lib/telemetry'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { UserId } from '/@/types/entity-ids'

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
  let hasTrackedAppStart = false

  const retrying = ref(false)
  let session = 0

  const loadMe = async (currentSession: number) => {
    let delay = 1000

    while (currentSession === session) {
      try {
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
      const data = await loadMe(currentSession)

      // 遅れて完了した IndexedDB の復元で最新の認証結果が上書きされるのを防ぐ
      await restored
      if (currentSession !== session) return

      state.detail = data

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
  ): Promise<MyUserDetail | undefined> => {
    const currentSession = session
    const [data] = await requestMe(currentSession)

    if (!data && riseAuthError && currentSession === session) {
      router.push('/login')
    }

    return data
  }

  const logout = async ({
    allSession = false
  }: { allSession?: boolean } = {}) => {
    session++
    retrying.value = false
    state.detail = undefined
    await apis.logout(undefined, allSession)
    deleteToken()
  }

  const onUserUpdated = (userId: UserId) => {
    if (myId.value !== userId) return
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
    retrying,
    fetchMe,
    logout
  }
})

export const useMeStore = convertToRefsStore(useMeStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMeStorePinia, import.meta.hot))
}
