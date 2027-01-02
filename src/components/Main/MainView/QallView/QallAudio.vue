<script setup lang="ts">
import { useQall } from '/@/composables/qall/useQall'

import VoiceComponent from './VoiceComponent.vue'

const { tracksMap, isScreenShareAudio } = useQall()
</script>
<template>
  <template v-for="[sid, track] in Array.from(tracksMap.entries())" :key="sid">
    <!-- 共有音声は、どの共有のものか届く前でも鳴らさない -->
    <VoiceComponent
      v-if="
        track.trackPublication?.kind === 'audio' &&
        track.isRemote &&
        !isScreenShareAudio(sid, track)
      "
      :track-info="track"
    />
  </template>
</template>
