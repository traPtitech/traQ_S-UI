<template>
  <teleport v-if="position" to="#stamp-picker-popup">
    <keep-alive>
      <StampPicker
        :class="$style.picker"
        :data-alignment="alignment"
        :style="{
          '--anchor-x': `${position.x}px`,
          '--anchor-y': `${position.y}px`,
          '--scrollbar-width': `${scrollbarWidth}px`
        }"
      />
    </keep-alive>
  </teleport>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue'

import { getScrollbarWidth } from '/@/lib/dom/scrollbar'
import { useStampPicker } from '/@/store/ui/stampPicker'

import StampPicker from './StampPicker.vue'

const { position, alignment, isStampPickerShown } = useStampPicker()
const scrollbarWidth = ref(0)

watch(
  isStampPickerShown,
  shown => {
    if (shown) scrollbarWidth.value = getScrollbarWidth()
  },
  { immediate: true }
)
</script>

<style lang="scss" module>
.picker {
  --margin: 16px;
  --picker-top: var(--anchor-y);

  position: fixed;
  top: 0;
  z-index: $z-index-stamp-picker;
  contain: content;
  max-height: calc(100dvh - 2 * var(--margin));
  transform: translateY(
    clamp(var(--margin), var(--picker-top), 100dvh - 100% - var(--margin))
  );

  &[data-alignment^='bottom'] {
    --picker-top: calc(var(--anchor-y) - 100%);
  }

  &[data-alignment$='left'] {
    left: clamp(0px, var(--anchor-x), 100% - var(--picker-width));
  }

  &[data-alignment$='right'] {
    --edge: min(var(--margin), (100% - var(--picker-width)) / 2);

    left: clamp(
      var(--edge),
      var(--anchor-x) - var(--picker-width),
      100% - var(--picker-width) - var(--edge)
    );
  }
}
</style>
