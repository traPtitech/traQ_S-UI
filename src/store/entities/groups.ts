import type { UserGroup } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { arrayToMap } from '/@/lib/basic/map'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import type { UserGroupId, UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'
import type { CacheStrategy } from './utils'
import { fetchWithCacheStrategy } from './utils'

const getUserGroup = createSingleflight(apis.getUserGroup.bind(apis))
const getUserGroups = createSingleflight(apis.getUserGroups.bind(apis))

const useGroupsStorePinia = defineStore('entities/groups', () => {
  const userGroupsMap = ref(new Map<UserGroupId, UserGroup>())
  const userGroupsMapFetched = ref(false)
  const userGroupsMapInitialFetchPromise =
    useTrueChangedPromise(userGroupsMapFetched)

  const gradeGroups = computed(() =>
    [...userGroupsMap.value.values()].filter(group => group.type === 'grade')
  )

  const teamGroups = computed(() =>
    [...userGroupsMap.value.values()].filter(group => group.type === 'team')
  )

  const getGradeGroupsByUserId = (userId: UserId) =>
    gradeGroups.value.find(userGroup =>
      userGroup.members.some(member => member.id === userId)
    )

  const getTeamGroupsByUserId = (userId: UserId) =>
    teamGroups.value.filter(userGroup =>
      userGroup.members.some(member => member.id === userId)
    )

  const getUserGroupByName = (name: string) => {
    const loweredName = name.toLowerCase()
    return [...userGroupsMap.value.values()].find(
      userGroup => userGroup?.name.toLowerCase() === loweredName
    )
  }

  const setUserGroup = (userGroup: UserGroup) => {
    userGroupsMap.value.set(userGroup.id, userGroup)
    entityMitt.emit('setUserGroup')
  }

  const deleteUserGroup = (userGroupId: UserGroupId) => {
    userGroupsMap.value.delete(userGroupId)
    entityMitt.emit('deleteUserGroup')
  }

  const fetchUserGroup = async ({
    userGroupId,
    cacheStrategy = 'waitForAllFetch'
  }: {
    userGroupId: UserGroupId
    cacheStrategy?: CacheStrategy
  }) => {
    const userGroup = await fetchWithCacheStrategy(
      cacheStrategy,
      userGroupsMap,
      userGroupId,
      userGroupsMapFetched.value,
      userGroupsMapInitialFetchPromise,
      getUserGroup,
      setUserGroup
    )
    return userGroup
  }

  const fetchUserGroupByName = async ({
    userGroupName,
    cacheStrategy = 'waitForAllFetch'
  }: {
    userGroupName: string
    cacheStrategy?: CacheStrategy
  }): Promise<UserGroup | undefined> => {
    // userGroupNameが空のものは存在しないので弾く
    if (userGroupName === '') {
      return undefined
    }

    const existing = getUserGroupByName(userGroupName)

    if (existing) {
      if (cacheStrategy === 'forceFetch') {
        return fetchUserGroup({
          userGroupId: existing.id,
          cacheStrategy: 'forceFetch'
        })
      }
      return existing
    }

    // キャッシュに存在してなかったかつ、全取得が完了してない場合は
    // 全取得を待って含まれてるか確認する
    if (!userGroupsMapFetched.value && cacheStrategy === 'waitForAllFetch') {
      await userGroupsMapInitialFetchPromise

      const res = getUserGroupByName(userGroupName)
      if (res) {
        return res
      }
    }

    // それでもなかったら、グループ全体を再取得する
    await fetchUserGroups({ ignoreCache: true })
    return getUserGroupByName(userGroupName)
  }

  const fetchUserGroups = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    if (!ignoreCache && userGroupsMapFetched.value) {
      return userGroupsMap.value
    }

    const [{ data: userGroups }, shared] = await getUserGroups()
    const newUserGroupsMap = arrayToMap(userGroups, 'id')
    if (!shared) {
      userGroupsMap.value = newUserGroupsMap
      userGroupsMapFetched.value = true
      entityMitt.emit('setUserGroups')
    }
    return newUserGroupsMap
  }

  wsListener.on('USER_GROUP_CREATED', ({ id }) => {
    fetchUserGroup({ userGroupId: id })
  })
  wsListener.on('USER_GROUP_UPDATED', ({ id }) => {
    fetchUserGroup({ userGroupId: id, cacheStrategy: 'forceFetch' })
  })
  wsListener.on('USER_GROUP_DELETED', ({ id }) => {
    deleteUserGroup(id)
  })
  wsListener.on('reconnect', () => {
    fetchUserGroups({ ignoreCache: true })
  })

  return {
    userGroupsMap,
    userGroupsMapInitialFetchPromise,
    gradeGroups,
    teamGroups,
    getGradeGroupsByUserId,
    getTeamGroupsByUserId,
    getUserGroupByName,
    setUserGroup,
    fetchUserGroup,
    fetchUserGroups,
    fetchUserGroupByName,
    userGroupsMapFetched
  }
})

export const useGroupsStore = convertToRefsStore(useGroupsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGroupsStorePinia, import.meta.hot))
}
