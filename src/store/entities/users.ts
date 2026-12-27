import type { User, UserDetail } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { arrayToMap } from '/@/lib/basic/map'
import type { ActiveUser } from '/@/lib/user'
import { isActive } from '/@/lib/user'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import type { UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'
import type { CacheStrategy } from './utils'
import { fetchWithCacheStrategy } from './utils'

const getUserByName = createSingleflight(
  async (name: string): Promise<{ data: User | undefined }> => {
    const res = await apis.getUsers(undefined, name)
    return { data: res.data[0] }
  }
)
const getUsers = createSingleflight(apis.getUsers.bind(apis))

const useUsersStorePinia = defineStore('entities/users', () => {
  const usersMap = ref(new Map<UserId, User>())
  const usersMapFetched = ref(false)
  const usersMapInitialFetchPromise = useTrueChangedPromise(usersMapFetched)
  const userDetailsMap = ref(new Map<UserId, UserDetail>())

  // GET /users/:userID は UserDetail を返すので、取得したら詳細のキャッシュにも保存する
  // singleflight の中で保存するので、他の取得とまとめられた場合も保存は1回だけになる
  const getUser = createSingleflight(async (userId: UserId) => {
    const res = await apis.getUser(userId)
    userDetailsMap.value.set(userId, res.data)
    return res
  })

  const activeUsersMap = computed(
    () =>
      new Map(
        [...usersMap.value.entries()].filter(
          (entry): entry is [UserId, ActiveUser] => isActive(entry[1])
        )
      )
  )

  const findUserByName = (name: string) => {
    const loweredName = name.toLowerCase()
    return [...usersMap.value.values()].find(
      user => user?.name.toLowerCase() === loweredName
    )
  }
  const setUser = (user: User) => {
    usersMap.value.set(user.id, user)
    entityMitt.emit('setUser')
  }
  const deleteUser = (userId: UserId) => {
    usersMap.value.delete(userId)
    userDetailsMap.value.delete(userId)
    entityMitt.emit('deleteUser')
  }

  const fetchUser = async ({
    userId,
    cacheStrategy = 'waitForAllFetch'
  }: {
    userId: UserId
    cacheStrategy?: CacheStrategy
  }) => {
    const user = await fetchWithCacheStrategy(
      cacheStrategy,
      usersMap,
      userId,
      usersMapFetched.value,
      usersMapInitialFetchPromise,
      getUser,
      setUser
    )
    return user
  }

  /**
   * ユーザーの詳細を取得する
   * APIから取得したときは usersMap と userDetailsMap の両方を更新する
   */
  const fetchUserDetail = async ({
    userId,
    cacheStrategy = 'useCache'
  }: {
    userId: UserId
    cacheStrategy?: Exclude<CacheStrategy, 'waitForAllFetch'>
  }): Promise<UserDetail> => {
    if (cacheStrategy === 'useCache') {
      const cached = userDetailsMap.value.get(userId)
      if (cached) {
        return cached
      }
    }

    const [{ data: res }, isShared] = await getUser(userId)
    // 他の取得とまとめられていた場合は既にcommitされてるためcommitしない
    if (!isShared) {
      setUser(res)
    }
    return res
  }

  const fetchUserByName = async ({
    userName,
    cacheStrategy = 'waitForAllFetch'
  }: {
    userName: string
    cacheStrategy?: CacheStrategy
  }) => {
    // userNameが空のものは存在しないので弾く
    if (userName === '') {
      return undefined
    }

    // キャッシュを利用する場合はこのブロックに入る
    if (cacheStrategy === 'useCache' || cacheStrategy === 'waitForAllFetch') {
      const res = findUserByName(userName)
      if (res) {
        return res
      }

      // キャッシュに存在してなかったかつ、全取得が完了してない場合は
      // 全取得を待って含まれてるか確認する
      if (cacheStrategy === 'waitForAllFetch' && !usersMapFetched.value) {
        await usersMapInitialFetchPromise

        const res = findUserByName(userName)
        if (res) {
          return res
        }
      }
    }

    const [{ data: res }, isShared] = await getUserByName(userName)
    // 他の取得とまとめられていた場合は既にcommitされてるためcommitしない
    if (!isShared && res) {
      setUser(res)
    }
    return res
  }

  const fetchUsers = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    if (!ignoreCache && usersMapFetched.value) {
      return usersMap.value
    }

    const [{ data: users }, shared] = await getUsers(true)
    const newUsersMap = arrayToMap(users, 'id')
    if (!shared) {
      usersMap.value = newUsersMap
      usersMapFetched.value = true
      entityMitt.emit('setUsers')
    }
    return newUsersMap
  }

  wsListener.on('USER_JOINED', ({ id }) => {
    fetchUser({ userId: id })
  })
  wsListener.on('USER_UPDATED', ({ id }) => {
    fetchUser({ userId: id, cacheStrategy: 'forceFetch' })
  })
  wsListener.on('USER_LEFT', ({ id }) => {
    deleteUser(id)
  })
  wsListener.on('USER_ICON_UPDATED', ({ id }) => {
    fetchUser({ userId: id, cacheStrategy: 'forceFetch' })
  })
  wsListener.on('USER_TAGS_UPDATED', ({ id }) => {
    // 詳細を取得したことのあるユーザーだけ取り直す
    if (!userDetailsMap.value.has(id)) return
    fetchUserDetail({ userId: id, cacheStrategy: 'forceFetch' })
  })
  wsListener.on('USER_OFFLINE', event => {
    if (!('last_online' in event) || typeof event.last_online !== 'string') {
      return
    }

    const { id, last_online } = event

    // 最終オンライン日時だけの更新では USER_UPDATED が来ないので、ここで反映する
    const detail = userDetailsMap.value.get(id)
    if (!detail) return
    userDetailsMap.value.set(id, { ...detail, lastOnline: last_online })
  })
  wsListener.on('reconnect', () => {
    fetchUsers({ ignoreCache: true })
  })

  return {
    usersMap,
    usersMapInitialFetchPromise,
    userDetailsMap,
    activeUsersMap,
    findUserByName,
    fetchUser,
    fetchUserDetail,
    fetchUserByName,
    fetchUsers
  }
})

export const useUsersStore = convertToRefsStore(useUsersStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useUsersStorePinia, import.meta.hot))
}
