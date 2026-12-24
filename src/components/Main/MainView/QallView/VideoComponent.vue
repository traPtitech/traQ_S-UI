<script setup lang="ts">
import { computed } from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useUsersStore } from '/@/store/entities/users'

import VideoTrack from './VideoTrack.vue'

const { trackInfo } = defineProps<{
  trackInfo: TrackInfo
}>()

const { usersMap } = useUsersStore()

const user = computed(() => usersMap.value.get(trackInfo.userId))
</script>

<template>
  <div :class="$style.UserCard">
    <!-- <button
      v-if="!trackInfo.isRemote && trackInfo.trackPublication"
      @click="removeVideoTrack(trackInfo.trackPublication)"
    >
      Remove Video
    </button> -->
    <VideoTrack :track-info="trackInfo" :class="$style.video" />
    <div :class="$style.NameLabel">
      {{ user?.name }}
    </div>
  </div>
</template>

<style lang="scss" module>
.video {
  width: 100%;
  height: 100%;
}
.NameLabel {
  position: absolute;
  left: 8px;
  bottom: 8px;
  display: flex;
  padding: 4px 12px;
  align-items: flex-start;
  gap: 8px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
}
.UserCard {
  background-color: #000;
  position: relative;
  overflow: hidden;
  border-radius: 12px;

  width: 100%;
  height: 100%;
}
</style>
