<template>
  <ModalFrame
    title="グループ"
    :subtitle="name"
    icon-name="group"
    return-button
    :edit-button="isAdmin"
    @edit="onGroupEdit"
  >
    <template #title-append>
      <UserGroupMemberCount
        v-if="group"
        :admin-count="adminCount"
        :member-count="memberCount"
        background="tertiary"
        :class="$style.memberCount"
        :data-has-edit-button="$boolAttr(isAdmin)"
      />
    </template>
    <template #default>
      <UserListItem
        v-for="user in users"
        :key="user.id"
        :user-id="user.id"
        :is-admin="user.isAdmin"
        :class="$style.item"
      >
        <div :class="$style.role" dir="auto">
          {{ user.role }}
        </div>
        <div
          v-if="user.isAdmin && !user.isMember"
          :class="$style.nonMemberAdmin"
        >
          グループ外管理者
        </div>
      </UserListItem>
    </template>
  </ModalFrame>
</template>

<script lang="ts" setup>
import type { UserGroupMember } from '@traptitech/traq'

import { computed } from 'vue'

import UserGroupMemberCount from '/@/components/UI/UserGroupMemberCount.vue'
import { constructGroupPath } from '/@/router/groups'
import { useMeStore } from '/@/store/domain/me'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'

import ModalFrame from '../Common/ModalFrame.vue'
import UserListItem from '../Common/UserListItem.vue'
import { useOpenLinkAndClearModal } from '../composables/useOpenLinkFromModal'

const props = defineProps<{
  id: string
}>()

const { activeUsersMap } = useUsersStore()
const { userGroupsMap } = useGroupsStore()

const group = computed(() => userGroupsMap.value.get(props.id))

type UserGroupMemberOrAdmin = UserGroupMember & {
  isMember: boolean
  isAdmin: boolean
}

const name = computed(() => group.value?.name)
const users = computed((): UserGroupMemberOrAdmin[] => {
  if (!group.value) return []

  const adminIds = new Set(group.value.admins)
  const members = new Map(group.value.members.map(m => [m.id, m]))
  return [
    ...group.value.admins.map(id => {
      const m = members.get(id)
      return { id, role: m?.role ?? '', isMember: !!m, isAdmin: true }
    }),
    ...group.value.members
      .filter(m => !adminIds.has(m.id))
      .map(m => ({ ...m, isMember: true, isAdmin: false }))
  ].filter(m => activeUsersMap.value.has(m.id))
})
const adminCount = computed(() => users.value.filter(u => u.isAdmin).length)
const memberCount = computed(() => users.value.filter(u => u.isMember).length)

const { myId } = useMeStore()
const isAdmin = computed(() => {
  if (!group.value) return false
  if (!myId.value) return false
  return group.value.admins.includes(myId.value)
})

const { openLinkAndClearModal } = useOpenLinkAndClearModal()

const onGroupEdit = (event: MouseEvent) => {
  openLinkAndClearModal(event, constructGroupPath(props.id))
}
</script>

<style lang="scss" module>
.item {
  margin: 8px 0;
  &:first-child {
    margin-top: 0;
  }
  &:last-child {
    margin-bottom: 0;
  }
}
.role {
  @include color-ui-secondary;
  @include size-body2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}
.nonMemberAdmin {
  @include color-ui-secondary;
  @include size-caption;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.memberCount {
  margin-left: auto;
  &[data-has-edit-button] {
    margin-right: 8px;
  }
}
</style>
