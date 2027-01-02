<script setup lang="ts">
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

import CardNameLabel from './CardNameLabel.vue'
import VideoTrack from './VideoTrack.vue'

const { trackInfo } = defineProps<{
  trackInfo: TrackInfo
}>()
</script>

<template>
  <div :class="$style.UserCard">
    <VideoTrack :track-info="trackInfo" :class="$style.video" />
    <CardNameLabel :track-info="trackInfo" />
  </div>
</template>

<style lang="scss" module>
.video {
  width: 100%;
  height: 100%;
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
