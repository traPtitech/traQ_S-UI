<template>
  <section :class="$style.editorView" :data-is-mobile="$boolAttr(isMobile)">
    <button
      v-if="!isMobile"
      type="button"
      :class="$style.backButton"
      @click="emit('back')"
    >
      <AIcon name="arrow-left" mdi :size="18" />
      <span>グループ一覧に戻る</span>
    </button>
    <div :class="$style.editor">
      <GroupListGroupEdit v-if="group" :group="group" />
      <LoadingSpinner v-else-if="!userGroupsAvailable" />
    </div>
  </section>
</template>

<script lang="ts" setup>
import { computed, watchEffect } from 'vue'
import { useRouter } from 'vue-router'

import AIcon from '/@/components/UI/AIcon.vue'
import LoadingSpinner from '/@/components/UI/LoadingSpinner.vue'
import useResponsive from '/@/composables/useResponsive'
import { groupListRouteName } from '/@/router/groups'
import { useGroupsStore } from '/@/store/entities/groups'
import type { UserGroupId } from '/@/types/entity-ids'

import GroupListGroupEdit from './GroupListGroupEdit.vue'
import useGroupManagementPermissions from './useGroupManagementPermissions'

const props = defineProps<{ groupId: UserGroupId }>()
const emit = defineEmits<{ back: [] }>()

const router = useRouter()
const { isMobile } = useResponsive()
const { myId, canManageGroup } = useGroupManagementPermissions()
const { userGroupsMap, available: userGroupsAvailable } = useGroupsStore()

const group = computed(() => {
  const candidate = userGroupsMap.value.get(props.groupId)

  return candidate && canManageGroup(candidate) ? candidate : undefined
})

watchEffect(() => {
  if (myId.value && userGroupsAvailable.value && !group.value) {
    void router.replace({ name: groupListRouteName })
  }
})
</script>

<style lang="scss" module>
.editorView {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;

  &[data-is-mobile] .editor {
    padding: 16px 20px 32px;
    scrollbar-gutter: auto;
  }
}

.backButton {
  @include color-ui-primary-inactive;
  @include size-body2;
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 4px;
  margin: 0 0 12px -4px;
  padding: 2px 4px;
  border-radius: 4px;
  font-weight: bold;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    @include color-ui-primary;
  }

  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: -2px;
  }
}

.editor {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 2px 2px 48px;
}
</style>
