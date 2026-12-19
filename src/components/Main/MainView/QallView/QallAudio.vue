<script setup lang="ts">
import { Track } from 'livekit-client'

import { useQall } from '/@/composables/qall/useQall'

import VoiceComponent from './VoiceComponent.vue'

const { tracksMap, screenShareTracks } = useQall()
</script>
<template>
  <template v-for="[sid, track] in Array.from(tracksMap.entries())" :key="sid">
    <!-- 共有音声は、どの共有のものか届く前でも鳴らさない -->
    <VoiceComponent
      v-if="
        track.trackPublication?.kind === 'audio' &&
        track.trackPublication.source !== Track.Source.ScreenShareAudio &&
        track.isRemote &&
        !screenShareTracks?.some?.(([_, valueSid]) => valueSid === sid)
      "
      :track-info="track"
    />
  </template>
</template>
