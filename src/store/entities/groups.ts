import type { UserGroup } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'
import type { UserGroupId, UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'

const useGroupsStorePinia = defineStore('entities/groups', () => {
  const userGroupsMap = ref(new Map<UserGroupId, UserGroup>())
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

  const groups = useEntityCollection({
    entities: userGroupsMap,
    loadAll: async () => (await apis.getUserGroups()).data,
    loadOne: async id => (await apis.getUserGroup(id)).data,
    onReplace: () => entityMitt.emit('setUserGroups'),
    onUpsert: () => entityMitt.emit('setUserGroup'),
    onRemove: () => entityMitt.emit('deleteUserGroup')
  })

  const ensureUserGroupByName = async (name: string) => {
    if (!name) return

    const cached = getUserGroupByName(name)
    if (cached) return cached

    await groups.ensure()
    const group = getUserGroupByName(name)
    if (group) return group

    // 名前で検索できる API がないため一覧から取得
    await groups.refresh()
    return getUserGroupByName(name)
  }

  wsListener.on('USER_GROUP_CREATED', ({ id }) => groups.onChanged(id))
  wsListener.on('USER_GROUP_UPDATED', ({ id }) => groups.onChanged(id))
  wsListener.on('USER_GROUP_DELETED', ({ id }) => groups.remove(id))

  return {
    userGroupsMap,
    waitForUserGroups: groups.waitForAvailable,
    gradeGroups,
    teamGroups,
    getGradeGroupsByUserId,
    getTeamGroupsByUserId,
    getUserGroupByName,
    setUserGroup: groups.upsert,
    ensureUserGroup: groups.ensureOne,
    ensureUserGroups: groups.ensure,
    refreshUserGroups: groups.refresh,
    ensureUserGroupByName,
    userGroupsAvailable: groups.available
  }
})

export const useGroupsStore = convertToRefsStore(useGroupsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGroupsStorePinia, import.meta.hot))
}
