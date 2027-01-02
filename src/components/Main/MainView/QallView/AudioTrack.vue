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

const play = () => {
  voice?.stop()
  const track = trackInfo.trackPublication?.track
  voice =
    track && audioElement.value
      ? receivedAudio.value?.play(track, audioElement.value, Number(volume))
      : undefined
}
onMounted(play)
// SIDは同じまま、トラックだけ替わることがある
watch(() => trackInfo.trackPublication?.track, play, { flush: 'post' })
watch(
  () => Number(volume),
  v => voice?.setVolume(v)
)
onUnmounted(() => voice?.stop())
</script>

<template>
  <audio :id="trackInfo.trackPublication?.trackSid" ref="audioElement" />
</template>
