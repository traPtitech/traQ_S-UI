<script setup lang="ts">
import { onMounted, onUnmounted, useTemplateRef, watchEffect } from 'vue'

import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import { masterVolumeToGain, resumeOnGesture } from '/@/lib/qall/audio'
import { useRtcSettings } from '/@/store/app/rtcSettings'

const { trackInfo, volume } = defineProps<{
  trackInfo: TrackInfo
  volume: number
}>()
const audioElement = useTemplateRef<HTMLMediaElement>('audioElement')
const audioContext = new AudioContext()
const gainNode = audioContext.createGain()
const stopResuming = resumeOnGesture(audioContext)
const { masterVolume } = useRtcSettings()
const { audioOutput } = useLiveKitSDK()
const output = audioOutput.value
const targetGain = () => Number(volume) * masterVolumeToGain(masterVolume.value)
gainNode.gain.value = targetGain()

watchEffect(() => {
  gainNode.gain.exponentialRampToValueAtTime(
    Math.max(targetGain(), 1e-44),
    audioContext.currentTime + 0.2
  )
})

// 外れるころにはトラックも要素も参照できないので、つないだときのものを外す
let detach = (): void => undefined

onMounted(() => {
  const track = trackInfo.trackPublication?.track
  const element = audioElement.value
  if (!track || !element) return
  // chromeだと一回要素に入れないと上手く再生してくれない
  track.attach(element)
  detach = () => track.detach(element)
  if (track.mediaStreamTrack) {
    // 同じ端末の画面共有は1つのMediaStreamにまとまって届き、最初の音声しか鳴らせない
    audioContext
      .createMediaStreamSource(new MediaStream([track.mediaStreamTrack]))
      .connect(gainNode)
    element.muted = true
    output?.start(audioContext, () => {
      gainNode.connect(audioContext.destination)
      audioContext.resume().catch(() => undefined)
    })
  }
})

onUnmounted(() => {
  stopResuming()
  detach()
  output?.remove(audioContext)
  audioContext.close().catch(() => undefined)
})
</script>

<template>
  <audio :id="trackInfo.trackPublication?.trackSid" ref="audioElement" />
</template>
