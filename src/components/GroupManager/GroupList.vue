<template>
  <div
    ref="scrollElement"
    :class="$style.scroller"
    :data-is-mobile="$boolAttr(isMobile)"
    role="region"
    aria-label="グループ一覧"
    tabindex="0"
  >
    <ul :class="$style.list" role="list" :style="listStyle">
      <li
        v-for="{ group, item } in rows"
        :key="group.id"
        :class="$style.row"
        :style="{ height: `${item.size}px` }"
        :aria-posinset="item.index + 1"
        :aria-setsize="groups.length"
      >
        <GroupListGroupView :group="group" @click-edit="select(group.id)" />
      </li>
    </ul>
  </div>
</template>

<script lang="ts" setup>
import type { UserGroup } from '@traptitech/traq'

import { computed, useTemplateRef } from 'vue'

import { useVirtualizer } from '@tanstack/vue-virtual'

import useResponsive from '/@/composables/useResponsive'
import type { UserGroupId } from '/@/types/entity-ids'

import GroupListGroupView from './GroupListGroupView.vue'

const ROW_HEIGHT = 84
const LIST_PADDING_START = 4
const LIST_PADDING_END = 40

const props = defineProps<{
  groups: readonly UserGroup[]
  initialScrollOffset: number
}>()

const emit = defineEmits<{
  (e: 'select', id: UserGroupId, scrollOffset: number): void
}>()

const { isMobile } = useResponsive()
const scrollElement = useTemplateRef('scrollElement')
const virtualizer = useVirtualizer(
  computed(() => ({
    count: props.groups.length,
    getScrollElement: () => scrollElement.value,
    getItemKey: (index: number) => props.groups[index]?.id ?? index,
    estimateSize: () => ROW_HEIGHT,
    initialOffset: props.initialScrollOffset,
    paddingStart: LIST_PADDING_START,
    paddingEnd: LIST_PADDING_END,
    overscan: 5
  }))
)

const virtualItems = computed(() => virtualizer.value.getVirtualItems())
const rows = computed(() =>
  virtualItems.value.flatMap(item => {
    const group = props.groups[item.index]

    return group ? [{ group, item }] : []
  })
)

const listStyle = computed(() => ({
  paddingTop: `${virtualItems.value[0]?.start ?? 0}px`,
  paddingBottom: `${
    virtualizer.value.getTotalSize() - (virtualItems.value.at(-1)?.end ?? 0)
  }px`
}))

const select = (id: UserGroupId) => {
  emit('select', id, scrollElement.value?.scrollTop ?? 0)
}

const scrollToTop = () => {
  virtualizer.value.scrollToOffset(0)
}

const focus = () => {
  scrollElement.value?.focus({ preventScroll: true })
}

defineExpose({ focus, scrollToTop })
</script>

<style lang="scss" module>
.scroller {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overflow-anchor: none;
}

.list {
  padding-inline: 0 8px;
}

.scroller[data-is-mobile] {
  scrollbar-gutter: auto;

  .list {
    padding-inline: 0;
  }
}

.row {
  display: flex;
  align-items: center;

  > * {
    width: 100%;
  }
}
</style>
