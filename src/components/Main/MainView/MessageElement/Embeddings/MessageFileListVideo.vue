<template>
  <div
    v-if="canShow"
    :class="$style.container"
    :style="thumbnailStyle"
    @pointerenter="saveScrollTop"
    @pointerdown.capture="saveScrollTop"
    @keydown.capture="saveScrollTop"
  >
    <div :class="$style.overlay">
      <MessageFileListItemContent :file-id="fileId" is-white />
    </div>
    <video
      ref="video"
      controls
      controlslist="nodownload"
      preload="none"
      draggable="false"
      :src="fileRawPath"
      :poster="filePosterPath"
      @fullscreenchange="onFullscreenChange"
    />
  </div>
  <div v-else :class="$style.error">表示できない動画です</div>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue'

import useFileThumbnail from '/@/composables/files/useFileThumbnail'
import { rAF } from '/@/lib/basic/timer'
import type { ChannelId, DMChannelId, FileId } from '/@/types/entity-ids'

import MessageFileListItemContent from './MessageFileListItemContent.vue'

const props = withDefaults(
  defineProps<{
    channelId: ChannelId | DMChannelId
    fileId?: FileId
  }>(),
  {
    fileId: ''
  }
)

const { fileRawPath, fileThumbnailSize, filePosterPath, canShow } =
  useFileThumbnail(props)
const thumbnailStyle = computed(() => {
  const { width, height } = fileThumbnailSize.value
  if (!width || !height) return undefined
  return {
    width: width + 'px',
    '--video-aspect-ratio': 'auto ' + width + ' / ' + height
  }
})

const video = useTemplateRef('video')
let savedScroll: { el: HTMLElement; top: number } | undefined

const getScrollParent = (el: HTMLElement | null) => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p
  }
  return null
}

const saveScrollTop = () => {
  if (document.fullscreenElement) return
  const el = getScrollParent(video.value)
  if (el) savedScroll = { el, top: el.scrollTop }
}

const onFullscreenChange = async () => {
  if (document.fullscreenElement === video.value || !savedScroll) return
  const { el, top } = savedScroll
  savedScroll = undefined
  for (let i = 0; i < 3; i++) {
    await rAF()
    if (!video.value?.isConnected || document.fullscreenElement) return
    el.scrollTop = top
  }
}
</script>

<style lang="scss" module>
.container {
  position: relative;
  overflow: hidden;
  box-sizing: border-box;
  width: 300px;
  min-width: min(160px, 100%);
  max-width: min(360px, 100%);
  /* 48px file information, 92px native controls and two 2px borders. */
  min-height: 144px;
  max-height: 450px;
  border: {
    width: 2px;
    style: solid;
    radius: 6px;
    color: $theme-ui-secondary-default;
  }
  video {
    display: block;
    width: 100%;
    max-width: 100%;
    height: auto;
    aspect-ratio: var(--video-aspect-ratio, auto);
    min-height: 140px;
    max-height: 446px;
    object-fit: contain;
    margin: auto;
  }
}

.overlay {
  @include background-common-overlay;
  container: video-overlay / inline-size;
  position: absolute;
  width: 100%;
  cursor: pointer;
  z-index: $z-index-message-attachment-video-overlay;
  backdrop-filter: blur(0px);
  opacity: 0;
  transition: all 0.2s ease;

  .container:hover & {
    backdrop-filter: blur(4px);
    opacity: 1;
  }
}

.error {
  padding: 16px 32px;
  max-width: min(600px, 100%);
  border: {
    width: 2px;
    style: solid;
    radius: 6px;
    color: $theme-ui-secondary-default;
  }
}
</style>
