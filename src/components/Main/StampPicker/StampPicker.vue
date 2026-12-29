<template>
  <ClickOutside @click-outside="closeStampPicker">
    <div :class="$style.container" :style="{ '--stamp-size': stampSizeRem }">
      <div :class="$style.inputContainer">
        <FilterInput
          ref="filterInputRef"
          v-model="filterState.query"
          :class="$style.filterInput"
          placeholder="スタンプを検索"
          disable-ime
          focus-on-mount
          @enter="onFilterEnter"
        />
        <StampPickerEffectToggleButton
          v-if="isEffectEnabled"
          :class="$style.effectButton"
          :is-active="shouldShowEffectSelector"
          :has-effect="hasEffect"
          @click="toggleShowEffect"
        />
      </div>
      <StampPickerStampList
        v-show="!shouldShowEffectSelector"
        :class="$style.stampList"
        :stamps="stamps"
        :animation-keys="animationKeys"
        @input-stamp="onInputStamp"
        @hover-stamp="hoveredStampId = $event"
      />
      <StampPickerEffectSelector
        v-if="shouldShowEffectSelector"
        v-model:size-effect="selectedSizeEffect"
        v-model:anime-effects="selectedAnimeEffects"
        :class="$style.effectSelector"
      />
      <StampPickerPreview
        v-if="previewStampId"
        :stamp-id="previewStampId"
        :size-effect="selectedSizeEffect"
        :anime-effects="selectedAnimeEffects"
      />
      <StampPickerStampSetSelector
        v-model:current-stamp-set="selectedStampSet"
        v-model:tab-order="tabOrder"
        :class="$style.paletteSelector"
        :stamp-sets="stampSets"
        :sortable="isRecommendationEnabled"
      />
    </div>
  </ClickOutside>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue'

import ClickOutside from '/@/components/UI/ClickOutside'
import FilterInput from '/@/components/UI/FilterInput.vue'
import useResponsive from '/@/composables/useResponsive'
import { useStampHistory } from '/@/store/domain/stampHistory'
import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useStampPicker } from '/@/store/ui/stampPicker'
import { useStampPickerSettings } from '/@/store/ui/stampPickerSettings'
import type { StampId } from '/@/types/entity-ids'

import StampPickerEffectSelector from './StampPickerEffectSelector.vue'
import StampPickerEffectToggleButton from './StampPickerEffectToggleButton.vue'
import StampPickerPreview from './StampPickerPreview.vue'
import StampPickerStampList from './StampPickerStampList.vue'
import StampPickerStampSetSelector from './StampPickerStampSetSelector.vue'
import useEffectSelector from './composables/useEffectSelector'
import useStampList from './composables/useStampList'
import useStampSetSelector from './composables/useStampSetSelector'
import { stampSizeRem } from './stampSize'

const { selectHandler, isEffectEnabled, closeStampPicker } = useStampPicker()
const { isRecommendationEnabled } = useStampPickerSettings()
const { upsertLocalStampHistory } = useStampHistory()
const { isMobile } = useResponsive()

const animationKeys = ref(new Map<StampId, number>())
const incrementAnimationKey = (id: StampId) => {
  const currentVal = animationKeys.value.get(id) ?? 0
  animationKeys.value.set(id, currentVal + 1)
}

const { stampSets, selectedStampSet, tabOrder } = useStampSetSelector()
const { stamps, filterState } = useStampList(selectedStampSet)

const {
  shouldShowEffectSelector,
  selectedSizeEffect,
  selectedAnimeEffects,
  hasEffect,
  toggleShowEffect
} = useEffectSelector()

const firstStampId = computed(() => stamps.value[0]?.id)
const hoveredStampId = ref<StampId>()
const previewStampId = computed(
  () => hoveredStampId.value ?? firstStampId.value
)

watch([selectedStampSet, () => filterState.query], () => {
  hoveredStampId.value = undefined
})

const { recordStampUsage } = useStampRecommendations()

const filterInputRef = ref<InstanceType<typeof FilterInput> | null>(null)

const onInputStamp = (id: StampId) => {
  upsertLocalStampHistory(id, new Date())
  recordStampUsage(id)
  selectHandler.value({
    id,
    sizeEffect: selectedSizeEffect.value,
    animeEffects: selectedAnimeEffects.value
  })
  incrementAnimationKey(id)

  if (!isMobile.value) {
    filterInputRef.value?.focus()
  }
}

const onFilterEnter = () => {
  if (firstStampId.value) onInputStamp(firstStampId.value)
}
</script>

<style lang="scss" module>
.container {
  @include background-primary;

  --picker-border: 2px;
  --list-padding: 4px;
  --picker-height: 320px;

  --grid-width: calc(10 * var(--stamp-size) + var(--scrollbar-width) + 1px);
  --picker-width: min(
    100%,
    max(
      340px,
      var(--grid-width) + var(--list-padding) + 2 * var(--picker-border)
    )
  );

  width: var(--picker-width);
  height: var(--picker-height);
  border-radius: 4px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: {
    style: solid;
    width: var(--picker-border);
    color: $theme-background-secondary-border;
  }
}
.inputContainer {
  display: flex;
  margin: 8px;
  flex-shrink: 0;
}
.filterInput {
  flex-grow: 1;
}
.effectButton {
  margin-left: 8px;
}
.stampList {
  padding-left: var(--list-padding);
}
.effectSelector {
  flex: 1 0;
}
.paletteSelector {
  flex-shrink: 0;
}
</style>
