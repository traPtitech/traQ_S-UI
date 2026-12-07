<template>
  <PrimaryViewHeaderPopupFrame
    :class="$style.menu"
    role="menu"
    aria-label="スレッドの操作"
    @keydown.enter="selectItem"
    @keydown.space.prevent="selectItem"
    @keydown.down.prevent="moveFocus($event, 1)"
    @keydown.up.prevent="moveFocus($event, -1)"
    @keydown.esc.stop.prevent="emit('dismiss')"
    @keydown.tab="emit('dismiss')"
  >
    <HeaderToolsMenuItem
      ref="firstItem"
      icon-name="notified-or-subscribed"
      label="通知設定"
      role="menuitem"
      tabindex="-1"
      @click-item="emit('openNotification')"
    />
    <HeaderToolsMenuItem
      v-if="showSearch"
      icon-name="search"
      icon-mdi
      label="スレッド内検索"
      role="menuitem"
      tabindex="-1"
      @click-item="emit('search')"
    />
    <HeaderToolsMenuItem
      icon-name="link"
      icon-mdi
      label="スレッドリンクをコピー"
      role="menuitem"
      tabindex="-1"
      @click-item="emit('copyLink')"
    />
    <HeaderToolsMenuItem
      v-if="hasEditPermission"
      icon-name="pencil"
      icon-mdi
      :label="
        isParentArchived
          ? '名前を変更（親チャンネルがアーカイブ済み）'
          : '名前を変更'
      "
      :disabled="disableEdit || isParentArchived"
      :aria-disabled="disableEdit || isParentArchived"
      role="menuitem"
      tabindex="-1"
      @click-item="emit('rename')"
    />
    <HeaderToolsMenuItem
      v-if="hasEditPermission && !isParentArchived"
      icon-name="archive"
      icon-mdi
      :label="isArchived ? 'アーカイブ解除' : 'アーカイブ'"
      :disabled="disableEdit"
      :aria-disabled="disableEdit"
      role="menuitem"
      tabindex="-1"
      @click-item="emit('toggleArchive')"
    />
  </PrimaryViewHeaderPopupFrame>
</template>

<script lang="ts" setup>
import { onMounted, shallowRef } from 'vue'

import PrimaryViewHeaderPopupFrame from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupFrame.vue'
import HeaderToolsMenuItem from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupMenuItem.vue'

withDefaults(
  defineProps<{
    showSearch?: boolean
    isArchived?: boolean
    isParentArchived?: boolean
    hasEditPermission: boolean
    disableEdit?: boolean
  }>(),
  {
    showSearch: true,
    isArchived: false,
    isParentArchived: false,
    disableEdit: false
  }
)

const emit = defineEmits<{
  openNotification: []
  search: []
  copyLink: []
  rename: []
  toggleArchive: []
  dismiss: []
}>()

const firstItem = shallowRef<InstanceType<typeof HeaderToolsMenuItem>>()
onMounted(() => firstItem.value?.$el.focus())

const selectItem = (event: KeyboardEvent) => {
  if (event.target instanceof HTMLElement) {
    event.target.closest<HTMLElement>('[role="menuitem"]')?.click()
  }
}

const moveFocus = (event: KeyboardEvent, direction: number) => {
  const menu = event.currentTarget
  if (!(menu instanceof HTMLElement)) return
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  const index = items.findIndex(item => item === document.activeElement)
  items[(index + direction + items.length) % items.length]?.focus()
}
</script>

<style lang="scss" module>
.menu {
  max-width: calc(100vw - 32px);
}
</style>
