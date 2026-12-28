<script setup lang="ts">
import { onMounted, onUnmounted, useTemplateRef, watch } from 'vue'

import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import type { Voice } from '/@/lib/qall/receivedAudio'

const { trackInfo, volume } = defineProps<{
  trackInfo: TrackInfo
  volume: number
}>()
const audioElement = useTemplateRef<HTMLMediaElement>('audioElement')

const { receivedAudio } = useLiveKitSDK()
let voice: Voice | undefined

onMounted(() => {
  const track = trackInfo.trackPublication?.track
  if (!track || !audioElement.value) return
  voice = receivedAudio.value?.play(track, audioElement.value, Number(volume))
})
watch(
  () => Number(volume),
  v => voice?.setVolume(v)
)
onUnmounted(() => voice?.stop())
</script>

<template>
  <audio :id="trackInfo.trackPublication?.trackSid" ref="audioElement" />
</template>
