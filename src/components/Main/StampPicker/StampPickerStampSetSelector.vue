<template>
  <div ref="tabStrip" :class="$style.scrollArea">
    <div :class="[$style.row, { [$style.dragging]: isDragging }]">
      <div
        :class="$style.tabList"
        role="group"
        aria-label="スタンプ一覧の切り替え"
        v-bind="listListeners"
        @contextmenu="onTabContextMenu"
        @dragstart.prevent
      >
        <StampPickerStampSetSelectorItem
          v-for="(set, index) in stampSets"
          :key="getStampSetKey(set)"
          :class="$style.item"
          :style="{ '--offset': `${offset(index) * 100}%` }"
          :stamp-set="set"
          :is-active="getStampSetKey(currentStampSet) === getStampSetKey(set)"
          @pointerdown="onPointerDown($event, index)"
          @click="currentStampSet = set"
        />
      </div>
      <template v-if="sortable && tabOrder.length > 0">
        <span :class="$style.divider" aria-hidden="true" />
        <button
          type="button"
          title="タブの並び順をリセット"
          :class="$style.resetButton"
          :disabled="isDragging"
          @click="resetTabOrder"
        >
          <AIcon mdi name="refresh" aria-hidden="true" />
        </button>
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { useTemplateRef, watchEffect } from 'vue'

import AIcon from '/@/components/UI/AIcon.vue'
import {
  type StampPickerTab,
  type StampSet,
  getStampSetKey
} from '/@/store/ui/stampPickerSettings'

import StampPickerStampSetSelectorItem from './StampPickerStampSetSelectorItem.vue'
import { useStampTabReorder } from './composables/useStampTabReorder'

const currentStampSet = defineModel<StampSet>('currentStampSet', {
  required: true
})

const tabOrder = defineModel<string[]>('tabOrder', { required: true })

const props = defineProps<{
  stampSets: StampPickerTab[]
  sortable: boolean
}>()

const tabStrip = useTemplateRef('tabStrip')
const { isDragging, offset, onPointerDown, listListeners } = useStampTabReorder(
  tabStrip,
  props,
  tabOrder
)

// html:has(...) * は無関係な DOM の追加・削除でもページ全体のスタイル再計算を招く。
watchEffect(onCleanup => {
  if (!isDragging.value) return

  const root = document.documentElement
  root.setAttribute('data-stamp-tab-dragging', '')
  onCleanup(() => root.removeAttribute('data-stamp-tab-dragging'))
})

const onTabContextMenu = (event: PointerEvent) => {
  if (props.sortable && event.pointerType === 'touch') event.preventDefault()
}

const resetTabOrder = () => {
  tabOrder.value = []
  tabStrip.value?.scrollTo({ left: 0 })
}
</script>

<style lang="scss" module>
$tab-height: 36px;

.scrollArea {
  @include background-secondary;
  position: relative;
  // スクロールバーが占める高さを含めて選択線の下に余白を確保する
  min-block-size: calc($tab-height + 8px);
  overflow-x: auto;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;

  @media (pointer: coarse) {
    overscroll-behavior: none;
  }
}
.row,
.tabList {
  display: flex;
  align-items: center;
}
.row {
  inline-size: max-content;
  padding-inline: 8px;
}
.tabList {
  flex: none;
}
.item,
.resetButton {
  flex: none;
  inline-size: 32px;
  block-size: $tab-height;
}
.divider {
  flex: 0 0 1px;
  height: 20px;
  margin-inline: 4px;
  background: $theme-ui-tertiary-default;
}
.resetButton {
  @include background-tertiary;
  @include color-ui-secondary;
  display: grid;
  place-items: center;
  cursor: pointer;

  &:hover {
    @include background-primary;
  }

  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: -2px;
  }
}
.dragging .divider,
.dragging .resetButton {
  visibility: hidden;
}
.dragging .item {
  transform: translateX(var(--offset));
  transition: transform 150ms ease;
}

:global(html[data-stamp-tab-dragging]),
:global(html[data-stamp-tab-dragging]) * {
  cursor: grabbing !important;
}
</style>
