import { type UserGroup, UserPermission } from '@traptitech/traq'

import { computed } from 'vue'

import { useMeStore } from '/@/store/domain/me'

const useGroupManagementPermissions = () => {
  const { detail, myId } = useMeStore()

  const managesAllGroups = computed(
    () =>
      detail.value?.permissions.includes(UserPermission.AllUserGroupsAdmin) ??
      false
  )

  const canManageGroup = (group: UserGroup) =>
    managesAllGroups.value ||
    (myId.value !== undefined && group.admins.includes(myId.value))

  return { myId, managesAllGroups, canManageGroup }
}

export default useGroupManagementPermissions
