<script setup lang="ts">
import {
  onActivated,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watchEffect
} from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const { trackInfo } = defineProps<{
  trackInfo: TrackInfo
}>()

const videoElement = useTemplateRef<HTMLVideoElement>('videoElement')
const volume = ref(1)
watchEffect(() => {
  if (videoElement.value) {
    videoElement.value.volume = volume.value
  }
})

// 外れるころにはトラックも要素も参照できないので、つないだときのものを外す
let detach = (): void => undefined

onMounted(() => {
  const track = trackInfo.trackPublication?.track
  const element = videoElement.value
  if (!track || !element) return
  track.attach(element)
  detach = () => track.detach(element)
})

// 設定画面などを開いて画面から外れると、ブラウザが映像を止める
onActivated(() => {
  videoElement.value?.play().catch(() => undefined)
})

onUnmounted(() => {
  detach()
})
</script>

<template>
  <video v-if="trackInfo.trackPublication" ref="videoElement" />
</template>
