<template>
  <div :class="$style.container">
    <component
      :is="
        featureFlags.message_scroll_anchor.enabled
          ? ClipsViewContentMain
          : LegacyClipsViewContentMain
      "
      v-if="!restoring"
      :key="clipFolderId"
      :clip-folder-id="clipFolderId"
    />
  </div>
</template>

<script lang="ts" setup>
import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import type { ClipFolderId } from '/@/types/entity-ids'

import ClipsViewContentMain from './ClipsViewContentMain.vue'
import LegacyClipsViewContentMain from './LegacyClipsViewContentMain.vue'

const { featureFlags, restoring } = useFeatureFlagSettings()

defineProps<{
  clipFolderId: ClipFolderId
}>()
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  width: 100%;
  height: 100%;
  background: var(--specific-main-view-background);
}
</style>
