<script setup lang="ts">
import { computed } from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useQallVolume } from '/@/composables/qall/useQallVolume'

import AudioTrack from './AudioTrack.vue'
import VideoComponent from './VideoComponent.vue'

const { trackInfo, audioTrackInfo, notMute } = defineProps<{
  trackInfo: TrackInfo
  audioTrackInfo: TrackInfo | undefined
  notMute?: boolean
}>()

const { getShareVolume, setShareVolume } = useQallVolume()

/** この画面で鳴らす、共有の音声 */
const playedAudio = computed(() =>
  notMute && trackInfo.isRemote && audioTrackInfo?.trackPublication
    ? audioTrackInfo
    : undefined
)
const audioSid = computed(() => playedAudio.value?.trackPublication?.trackSid)
const volume = computed({
  get: () => getShareVolume(audioSid.value ?? ''),
  set: v => setShareVolume(audioSid.value ?? '', v)
})
</script>

<template>
  <div :class="$style.container">
    <VideoComponent v-if="trackInfo.trackPublication" :track-info="trackInfo" />
    <AudioTrack
      v-if="playedAudio"
      :key="audioSid"
      :track-info="playedAudio"
      :volume="volume"
    />
    <input
      v-if="playedAudio"
      v-model.number="volume"
      type="range"
      aria-label="共有の音量"
      min="0"
      max="2"
      step="0.01"
      :class="$style.volume"
      @click.stop
    />
  </div>
</template>

<style lang="scss" module>
.container {
  width: 100%;
  height: 100%;
  position: relative;
}
.volume {
  position: absolute;
  bottom: 0;
  right: 4px;
  width: 4rem;
}
</style>
