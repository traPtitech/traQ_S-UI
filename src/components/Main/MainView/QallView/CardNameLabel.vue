<script setup lang="ts">
import { computed } from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useQall } from '/@/composables/qall/useQall'
import { useUsersStore } from '/@/store/entities/users'

const { trackInfo } = defineProps<{
  trackInfo: TrackInfo
}>()

const { cardDeviceLabels } = useQall()
const { usersMap } = useUsersStore()
const user = computed(() => usersMap.value.get(trackInfo.userId))
const deviceLabel = computed(() =>
  cardDeviceLabels.value.get(trackInfo.identity)
)
</script>

<template>
  <div :class="$style.container">
    <span :class="$style.name">{{ user?.name }}</span>
    <span v-if="deviceLabel" :class="$style.deviceLabel">
      {{ deviceLabel }}
    </span>
  </div>
</template>

<style lang="scss" module>
.container {
  position: absolute;
  left: 8px;
  bottom: 8px;
  max-width: calc(100% - 16px);
  display: flex;
  padding: 4px 12px;
  align-items: baseline;
  gap: 8px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
}

// 長い名前で、端末の名前をはみ出させない
.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deviceLabel {
  flex-shrink: 0;
  @include size-caption;
}
</style>
