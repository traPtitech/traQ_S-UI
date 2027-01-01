import type { User, UserDetail } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import type { ActiveUser } from '/@/lib/user'
import { isActive } from '/@/lib/user'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'
import type { UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'

const useUsersStorePinia = defineStore('entities/users', () => {
  const usersMap = ref(new Map<UserId, User>())
  const userDetailsMap = ref(new Map<UserId, UserDetail>())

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

  let session = 0
  const users = useEntityCollection({
    entities: usersMap,
    loadAll: async () => (await apis.getUsers(true)).data,
    loadOne: async id => (await apis.getUser(id)).data,
    onDetail: detail => userDetailsMap.value.set(detail.id, detail),
    onReplace: () => entityMitt.emit('setUsers'),
    onUpsert: () => entityMitt.emit('setUser'),
    onRemove: id => {
      userDetailsMap.value.delete(id)
      entityMitt.emit('deleteUser')
    },
    onClear: () => {
      session++
      userDetailsMap.value.clear()
    }
  })

  const ensureUserDetail = async (id: UserId) =>
    userDetailsMap.value.get(id) ?? users.refreshOne(id)

  const getUserByName = createSingleflight(
    async (name: string, current: number) => {
      const { data } = await apis.getUsers(undefined, name)
      if (session !== current) return
      return data[0]
    }
  )

  const ensureUserByName = async (name: string) => {
    if (!name) return

    const cached = findUserByName(name)
    if (cached) return cached

    const [user, shared] = await getUserByName(name, session)
    if (!user) return

    const existing = usersMap.value.get(user.id)
    if (existing) return existing
    if (!shared) users.upsert(user)

    return user
  }

  wsListener.on('USER_JOINED', ({ id }) => users.onChanged(id))
  wsListener.on('USER_UPDATED', ({ id }) => users.onChanged(id))
  wsListener.on('USER_LEFT', ({ id }) => users.remove(id))
  wsListener.on('USER_ICON_UPDATED', ({ id }) => users.onChanged(id))

  wsListener.on('USER_TAGS_UPDATED', ({ id }) => {
    if (userDetailsMap.value.has(id) || users.isFetching(id)) {
      users.onChanged(id)
    }
  })

  wsListener.on('USER_OFFLINE', ({ id, last_online }) => {
    // 最終オンライン日時だけの変更は USER_UPDATED の対象外
    const detail = userDetailsMap.value.get(id)
    if (!detail) return
    userDetailsMap.value.set(id, { ...detail, lastOnline: last_online })
  })

  return {
    usersMap,
    usersAvailable: users.available,
    waitForUsers: users.waitForAvailable,
    userDetailsMap,
    activeUsersMap,
    findUserByName,
    ensureUser: users.ensureOne,
    ensureUserDetail,
    refreshUserDetail: users.refreshOne,
    ensureUserByName,
    ensureUsers: users.ensure,
    refreshUsers: users.refresh
  }
})

export const useUsersStore = convertToRefsStore(useUsersStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useUsersStorePinia, import.meta.hot))
}
