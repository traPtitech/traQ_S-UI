<template>
  <div :class="$style.container">
    <div :class="$style.name">
      <bdi :class="$style.nameText" dir="auto">{{ groupName }}</bdi>
      <UserGroupMemberCount
        :admin-count="group.admins.length"
        :member-count="group.members.length"
        :class="$style.memberCount"
      />
    </div>
    <div :class="$style.adminList">
      <AIcon name="crown" mdi />
      <UserIconEllipsisList
        direction="row"
        :user-ids="group.admins"
        prevent-modal
      />
    </div>
    <div :class="$style.actions">
      <IconButton
        icon-name="pencil-outline"
        icon-mdi
        title="編集"
        :aria-label="`${groupName}を編集`"
        :class="$style.actionButton"
        @click="emit('clickEdit')"
      />
      <IconButton
        icon-name="delete"
        icon-mdi
        title="削除"
        :aria-label="`${groupName}を削除`"
        :disabled="isDeleting"
        :class="[$style.actionButton, $style.deleteButton]"
        @click="onClickDelete"
      />
    </div>
  </div>
</template>

<script lang="ts" setup>
import type { UserGroup } from '@traptitech/traq'

import { computed, ref } from 'vue'

import AIcon from '/@/components/UI/AIcon.vue'
import IconButton from '/@/components/UI/IconButton.vue'
import UserGroupMemberCount from '/@/components/UI/UserGroupMemberCount.vue'
import UserIconEllipsisList from '/@/components/UI/UserIconEllipsisList.vue'
import apis from '/@/lib/apis'
import {
  isolateBidiText,
  makeInvisibleCharactersRemover
} from '/@/lib/basic/string'
import { useToastStore } from '/@/store/ui/toast'

const props = defineProps<{
  group: UserGroup
}>()

const emit = defineEmits<{
  (e: 'clickEdit'): void
}>()

const { addErrorToast } = useToastStore()
const isDeleting = ref(false)
const removeDirectionalCharacters = makeInvisibleCharactersRemover({
  basic: false,
  directional: true
})
const groupName = computed(
  () => removeDirectionalCharacters(props.group.name) || props.group.id
)

const onClickDelete = async () => {
  if (isDeleting.value) return

  const isolatedName = isolateBidiText(groupName.value)
  if (!confirm(`本当にグループ「${isolatedName}」を削除しますか？`)) return

  isDeleting.value = true
  try {
    await apis.deleteUserGroup(props.group.id)
  } catch {
    addErrorToast('グループの削除に失敗しました')
  } finally {
    isDeleting.value = false
  }
}
</script>

<style lang="scss" module>
.container {
  display: grid;
  grid-template:
    'name actions'
    'adminList actions' / minmax(0, 1fr) min-content;
  align-items: center;
  row-gap: 4px;
  column-gap: 12px;
  padding: 8px 4px;
}

.name {
  @include color-ui-primary;
  grid-area: name;
  display: flex;
  align-items: center;
  min-width: 0;
  font-weight: bold;
  text-align: left;
}

.nameText {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.memberCount {
  margin-left: 0.5rem;
}

.adminList {
  @include color-ui-secondary;
  grid-area: adminList;
  display: flex;
  align-items: center;
  min-height: 40px;
  gap: 6px;
}

.actions {
  grid-area: actions;
  display: flex;
  align-items: center;
  gap: 8px;
}

.actionButton {
  @include color-ui-primary-inactive;
  padding: 4px;
  border-radius: 4px;

  &:hover,
  &:focus-visible {
    @include color-ui-primary;
  }

  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: -2px;
  }

  &[aria-disabled='true'] {
    opacity: 0.5;
  }
}

.deleteButton {
  &:hover,
  &:focus-visible {
    color: $theme-accent-error-default;
  }
}
</style>
