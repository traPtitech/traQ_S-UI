<template>
  <main :class="$style.page" :data-is-mobile="$boolAttr(isMobile)">
    <div :class="$style.container">
      <header :class="$style.header">
        <ReturnButton
          v-if="selectedGroup && isMobile"
          :class="$style.returnButton"
          :size="36"
          aria-label="グループ一覧に戻る"
          title="グループ一覧に戻る"
          @click="selectGroup()"
        />
        <h2
          v-if="selectedGroup"
          :key="selectedGroup.id"
          ref="editorHeading"
          :class="$style.title"
          tabindex="-1"
        >
          ユーザーグループを編集
        </h2>
        <h2 v-else :class="[$style.title, $style.listTitle]">
          ユーザーグループ管理
        </h2>
        <FormButton
          v-if="!selectedGroup && !isMobile"
          :class="$style.create"
          label="新規作成"
          @click="openGroupCreateModal"
        />
        <CloseButton
          :class="$style.close"
          :size="isMobile ? 36 : 56"
          :with-text="!isMobile"
          aria-label="閉じる"
          @click="close"
        />
      </header>

      <section
        v-if="selectedGroup"
        :key="selectedGroup.id"
        :class="$style.editorView"
      >
        <button
          v-if="!isMobile"
          type="button"
          :class="$style.backButton"
          @click="selectGroup()"
        >
          <AIcon name="arrow-left" mdi :size="18" />
          <span>グループ一覧に戻る</span>
        </button>
        <div :class="$style.editor">
          <GroupListGroupEdit :group="selectedGroup" />
        </div>
      </section>

      <section v-else :class="$style.listView">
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
          <div :class="$style.searchGroup">
            <FilterInput
              v-model="query"
              :placeholder="
                isMobile
                  ? 'グループを検索'
                  : 'グループを検索 (グループ名・説明・タイプ・ユーザー)'
              "
            />
            <p v-if="isMobile" :class="$style.searchHint">
              グループ名・説明・タイプ・ユーザーで検索できます
            </p>
          </div>
        </div>
        <p v-if="filteredGroups.length === 0" :class="$style.empty">
          {{ emptyMessage }}
        </p>
        <GroupList
          v-else
          ref="groupList"
          :groups="filteredGroups"
          :initial-scroll-offset="listScrollOffset"
          @select="openGroup"
        />
      </section>
    </div>
  </main>
</template>

<script lang="ts" setup>
import { type UserGroup, UserPermission } from '@traptitech/traq'

import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import AIcon from '/@/components/UI/AIcon.vue'
import CloseButton from '/@/components/UI/CloseButton.vue'
import FilterInput from '/@/components/UI/FilterInput.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import ReturnButton from '/@/components/UI/ReturnButton.vue'
import useGroupCreateModalOpener from '/@/composables/modal/useGroupCreateModalOpener'
import useClose from '/@/composables/useClose'
import useResponsive from '/@/composables/useResponsive'
import { compareString } from '/@/lib/basic/string'
import { useMeStore } from '/@/store/domain/me'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'
import type { UserGroupId } from '/@/types/entity-ids'

import GroupList from './GroupList.vue'
import GroupListGroupEdit from './GroupListGroupEdit.vue'
import { filterGroups } from './groupSearch'

const route = useRoute()
const router = useRouter()
const { close } = useClose()
const { isMobile } = useResponsive()
const { openGroupCreateModal } = useGroupCreateModalOpener()
const { detail, myId } = useMeStore()
const { usersMap, fetchUsers } = useUsersStore()
const { userGroupsMap, fetchUserGroups } = useGroupsStore()

fetchUsers()
fetchUserGroups()

const managesAllGroups = computed(
  () =>
    detail.value?.permissions.includes(UserPermission.AllUserGroupsAdmin) ??
    false
)

const canManageGroup = (group: UserGroup) =>
  managesAllGroups.value ||
  (myId.value !== undefined && group.admins.includes(myId.value))

const groups = computed(() =>
  [...userGroupsMap.value.values()]
    .filter(canManageGroup)
    .sort((a, b) => compareString(a.name, b.name))
)

const query = ref('')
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

const selectedGroup = computed(() => {
  const group = userGroupsMap.value.get(route.hash.slice(1))

  return group && canManageGroup(group) ? group : undefined
})

const selectGroup = (id?: UserGroupId) => {
  void router.push({ hash: id ? `#${id}` : '' })
}

const listScrollOffset = ref(0)
const groupList = useTemplateRef('groupList')
const editorHeading = useTemplateRef('editorHeading')

const openGroup = (id: UserGroupId, scrollOffset: number) => {
  listScrollOffset.value = scrollOffset
  selectGroup(id)
}

watch(query, () => {
  listScrollOffset.value = 0
  groupList.value?.scrollToTop()
})

watch(
  editorHeading,
  heading => {
    if (heading) {
      heading.focus({ preventScroll: true })
    } else {
      groupList.value?.focus()
    }
  },
  { flush: 'post' }
)
</script>

<style lang="scss" module>
.page {
  @include background-primary;
  position: relative;
  height: 100%;
}

.container {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-width: 1000px;
  margin: 0 auto;
  padding: 52px clamp(112px, 13vw, 140px) 0;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  margin-bottom: 16px;
}

.title {
  @include color-ui-primary;
  @include size-h1;
  flex: 1;
  min-width: 0;
  font-weight: bold;
}

.close {
  position: absolute;
  top: 30px;
  right: clamp(20px, 4vw, 60px);
  flex-shrink: 0;
}

.listView {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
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

.searchGroup {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.searchHint {
  @include color-ui-secondary;
  @include size-caption;
}

.create {
  flex-shrink: 0;
  margin-inline-start: auto;
  white-space: nowrap;
}

.editorView {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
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

.returnButton {
  display: grid;
  flex: 0 0 36px;
  place-items: center;
  height: 36px;
  border-radius: 4px;

  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: -2px;
  }
}

.page[data-is-mobile] {
  .container {
    padding: 0;
  }

  .header {
    @include background-secondary;
    gap: 8px;
    min-height: 80px;
    margin-bottom: 0;
    padding: 20px 12px;
  }

  .close {
    position: static;
  }

  .title {
    @include size-h2;
    text-align: center;
  }

  .listTitle {
    padding-inline-start: 44px;
  }

  .listView {
    padding: 16px 20px 0;
  }

  .editor {
    padding: 16px 20px 32px;
    scrollbar-gutter: auto;
  }
}
</style>
