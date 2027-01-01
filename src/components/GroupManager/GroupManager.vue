<template>
  <main :class="$style.page" :data-is-mobile="$boolAttr(isMobile)">
    <div :class="$style.container">
      <header :class="$style.header">
        <ReturnButton
          v-if="isEditing && isMobile"
          :class="$style.returnButton"
          :size="36"
          aria-label="グループ一覧に戻る"
          title="グループ一覧に戻る"
          @click="returnToList"
        />
        <h2
          v-if="isEditing"
          :key="route.path"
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
          v-if="!isEditing && !isMobile"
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

      <RouterView v-slot="{ Component, route: childRoute }">
        <component
          :is="Component"
          v-if="childRoute.name === groupListRouteName"
          v-model:query="query"
          v-model:scroll-offset="listScrollOffset"
          :focus-on-mount="restoreListFocus"
        />
        <component
          :is="Component"
          v-else-if="childRoute.name === groupEditRouteName"
          :key="childRoute.path"
          @back="returnToList"
        />
      </RouterView>
    </div>
  </main>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import CloseButton from '/@/components/UI/CloseButton.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import ReturnButton from '/@/components/UI/ReturnButton.vue'
import useGroupCreateModalOpener from '/@/composables/modal/useGroupCreateModalOpener'
import useClose from '/@/composables/useClose'
import useResponsive from '/@/composables/useResponsive'
import { groupEditRouteName, groupListRouteName } from '/@/router/groups'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'

const route = useRoute()
const router = useRouter()
const { close } = useClose()
const { isMobile } = useResponsive()
const { openGroupCreateModal } = useGroupCreateModalOpener()
const { ensureUsers } = useUsersStore()
const { ensureUserGroups } = useGroupsStore()

ensureUsers()
ensureUserGroups()

const isEditing = computed(() => route.name === groupEditRouteName)
const editorHeading = useTemplateRef('editorHeading')
const query = ref('')
const listScrollOffset = ref(0)
const restoreListFocus = ref(false)

const returnToList = () => {
  const previousPath = router.options.history.state['back']
  if (
    typeof previousPath === 'string' &&
    router.resolve(previousPath).name === groupListRouteName
  ) {
    router.back()
    return
  }

  void router.replace({ name: groupListRouteName })
}

watch(isEditing, (editing, wasEditing) => {
  restoreListFocus.value = wasEditing && !editing
})

watch(editorHeading, heading => heading?.focus({ preventScroll: true }), {
  flush: 'post'
})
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

.create {
  flex-shrink: 0;
  margin-inline-start: auto;
  white-space: nowrap;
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
}
</style>
