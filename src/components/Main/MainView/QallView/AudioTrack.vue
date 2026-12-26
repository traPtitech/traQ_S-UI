<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  useTemplateRef,
  watchEffect
} from 'vue'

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

const createWebAudio = () => {
  try {
    const context = new AudioContext()
    return { context, gainNode: context.createGain() }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] Web Audio is not available', e)
    return undefined
  }
}
/** なければ、audio要素からそのまま鳴らす。そのときは出力先を選べず、音量も100%までになる */
const webAudio = createWebAudio()
const stopResuming = webAudio && resumeOnGesture(webAudio.context)
const { masterVolume } = useRtcSettings()
const { audioOutput } = useLiveKitSDK()
const output = audioOutput.value
const targetGain = computed(
  () => Number(volume) * masterVolumeToGain(masterVolume.value)
)

if (webAudio) {
  const { context, gainNode } = webAudio
  gainNode.gain.value = targetGain.value
  watchEffect(() => {
    gainNode.gain.exponentialRampToValueAtTime(
      Math.max(targetGain.value, 1e-44),
      context.currentTime + 0.2
    )
  })
}

// 外れるころにはトラックも要素も参照できないので、つないだときのものを外す
let detach = (): void => undefined

onMounted(() => {
  const track = trackInfo.trackPublication?.track
  const element = audioElement.value
  if (!track || !element) return
  if (!webAudio) {
    watchEffect(() => {
      element.volume = Math.min(targetGain.value, 1)
    })
  }
  // chromeだと一回要素に入れないと上手く再生してくれない
  track.attach(element)
  detach = () => track.detach(element)
  if (webAudio && track.mediaStreamTrack) {
    const { context, gainNode } = webAudio
    // 同じ端末の画面共有は1つのMediaStreamにまとまって届き、最初の音声しか鳴らせない
    context
      .createMediaStreamSource(new MediaStream([track.mediaStreamTrack]))
      .connect(gainNode)
    element.muted = true
    output?.start(context, () => {
      gainNode.connect(context.destination)
      context.resume().catch(() => undefined)
    })
  }
})

onUnmounted(() => {
  stopResuming?.()
  detach()
  if (!webAudio) return
  output?.remove(webAudio.context)
  webAudio.context.close().catch(() => undefined)
})
</script>

<template>
  <audio :id="trackInfo.trackPublication?.trackSid" ref="audioElement" />
</template>
