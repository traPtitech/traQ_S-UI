<script setup lang="ts">
import { onActivated, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const { trackInfo } = defineProps<{
  trackInfo: TrackInfo
}>()

const videoElement = useTemplateRef<HTMLVideoElement>('videoElement')

// 外れるころにはトラックも要素も参照できないので、つないだときのものを外す
let detach: (() => void) | undefined

const attach = () => {
  detach?.()
  detach = undefined
  const track = trackInfo.trackPublication?.track
  const element = videoElement.value
  if (!track || !element) return
  track.attach(element)
  detach = () => track.detach(element)
}
onMounted(attach)
// SIDは同じまま、トラックだけ替わることがある
watch(() => trackInfo.trackPublication?.track, attach, { flush: 'post' })

// 設定画面などを開いて画面から外れると、ブラウザが映像を止める
onActivated(() => {
  videoElement.value?.play().catch(() => undefined)
})

onUnmounted(() => {
  detach?.()
})
</script>

<template>
  <video v-if="trackInfo.trackPublication" ref="videoElement" />
</template>
