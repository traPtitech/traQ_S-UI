<template>
  <section :class="$style.listView" :data-is-mobile="$boolAttr(isMobile)">
    <div :class="$style.listControls">
      <div :class="$style.listHeader">
        <p :class="$style.description">
          {{
            managesAllGroups
              ? 'すべてのグループ一覧'
              : '自分が管理者になっているグループ一覧'
          }}
        </p>
        <FormButton
          v-if="isMobile"
          :class="$style.create"
          label="新規作成"
          @click="openGroupCreateModal"
        />
      </div>
      <FilterInput
        ref="searchInput"
        v-model="query"
        placeholder="グループ名・ユーザーなどで検索"
      />
    </div>
    <p v-if="filteredGroups.length === 0" :class="$style.empty">
      {{ emptyMessage }}
    </p>
    <GroupList
      v-else
      ref="groupList"
      :groups="filteredGroups"
      :initial-scroll-offset="scrollOffset"
      @select="openGroup"
    />
  </section>
</template>

<script lang="ts" setup>
import {
  computed,
  onBeforeUnmount,
  onMounted,
  useTemplateRef,
  watch
} from 'vue'
import { useRouter } from 'vue-router'

import FilterInput from '/@/components/UI/FilterInput.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import useGroupCreateModalOpener from '/@/composables/modal/useGroupCreateModalOpener'
import useResponsive from '/@/composables/useResponsive'
import { compareString } from '/@/lib/basic/string'
import { groupEditRouteName } from '/@/router/groups'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'
import type { UserGroupId } from '/@/types/entity-ids'

import GroupList from './GroupList.vue'
import { filterGroups } from './groupSearch'
import useGroupManagementPermissions from './useGroupManagementPermissions'

const props = defineProps<{ focusOnMount: boolean }>()
const query = defineModel<string>('query', { required: true })
const scrollOffset = defineModel<number>('scrollOffset', { required: true })

const router = useRouter()
const { isMobile } = useResponsive()
const { openGroupCreateModal } = useGroupCreateModalOpener()
const { managesAllGroups, canManageGroup } = useGroupManagementPermissions()
const { usersMap } = useUsersStore()
const { userGroupsMap } = useGroupsStore()

const groups = computed(() =>
  [...userGroupsMap.value.values()]
    .filter(canManageGroup)
    .sort((a, b) => compareString(a.name, b.name))
)

const filteredGroups = computed(() => {
  if (!query.value.trim()) return groups.value

  void usersMap.value.size
  return filterGroups(groups.value, usersMap.value, query.value)
})

const emptyMessage = computed(() => {
  if (query.value.trim()) return '一致するユーザーグループがありません'
  if (managesAllGroups.value) return 'ユーザーグループがありません'

  return '自分が管理者になっているユーザーグループはありません'
})

const searchInput = useTemplateRef('searchInput')
const groupList = useTemplateRef('groupList')

const openGroup = (groupId: UserGroupId) => {
  void router.push({ name: groupEditRouteName, params: { groupId } })
}

watch(query, () => {
  scrollOffset.value = 0
  groupList.value?.scrollToTop()
})

onMounted(() => {
  if (!props.focusOnMount) return

  const focusTarget = groupList.value ?? searchInput.value
  focusTarget?.focus()
})

onBeforeUnmount(() => {
  scrollOffset.value = groupList.value?.getScrollOffset() ?? 0
})
</script>

<style lang="scss" module>
.listView {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;

  &[data-is-mobile] {
    padding: 16px 20px 0;
  }
}

.listControls {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 12px;
}

.listHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.description,
.empty {
  @include color-ui-secondary;
}

.empty {
  padding-top: 24px;
}

.create {
  flex-shrink: 0;
  margin-inline-start: auto;
  white-space: nowrap;
}
</style>
