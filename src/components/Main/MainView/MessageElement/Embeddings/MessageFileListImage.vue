<template>
  <template v-if="canShow">
    <a
      v-if="isLarge"
      :href="fileLink"
      :class="$style.largeContainer"
      @click="onFileLinkClick"
    >
      <img
        draggable="false"
        :alt="name"
        :src="fileThumbnailPath"
        :style="thumbnailStyle"
        :height="fileThumbnailSize.height"
        :width="fileThumbnailSize.width"
      />
      <PlayIcon v-if="isAnimatedImage" :class="$style.playIcon" />
    </a>
    <a
      v-else
      :href="fileLink"
      :class="$style.container"
      @click="onFileLinkClick"
    >
      <!--
        CSSで固定値指定なのでheight, widthはつけない
      -->
      <img draggable="false" :alt="name" :src="fileThumbnailPath" />
      <PlayIcon v-if="isAnimatedImage" :class="$style.playIcon" />
    </a>
  </template>
  <div v-else :class="$style.container">表示できない画像です</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

import PlayIcon from '/@/components/UI/PlayIcon.vue'
import useFileThumbnail from '/@/composables/files/useFileThumbnail'
import type { ChannelId, DMChannelId, FileId } from '/@/types/entity-ids'

const props = withDefaults(
  defineProps<{
    channelId: ChannelId | DMChannelId
    isLarge?: boolean
    fileId?: FileId
  }>(),
  {
    isLarge: false,
    fileId: ''
  }
)

const {
  name,
  fileLink,
  onFileLinkClick,
  canShow,
  fileThumbnailPath,
  fileThumbnailSize,
  isAnimatedImage
} = useFileThumbnail(props)

const thumbnailStyle = computed(() => {
  const { width, height } = fileThumbnailSize.value
  if (!width || !height) return

  return {
    '--thumbnail-width': `${width}px`,
    '--thumbnail-ratio': width / height
  }
})
</script>

<style lang="scss" module>
.container {
  flex-shrink: 0;
  position: relative;
  width: 240px;
  max-width: 100%;
  height: 160px;
  border-radius: 6px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  border: {
    width: 2px;
    style: solid;
    color: $theme-background-secondary-border;
  }

  img {
    max-height: 100%;
    object-fit: contain;
    cursor: pointer;
  }
}
.largeContainer {
  flex-shrink: 0;
  position: relative;
  display: flex;
  border-radius: 6px;
  overflow: hidden;
  border: {
    width: 2px;
    style: solid;
    color: $theme-background-secondary-border;
  }
  max-width: 100%;

  img {
    width: clamp(100px, 100%, 600px);
    height: auto;
    max-height: 450px;
    object-fit: contain;
    cursor: pointer;

    // 親の幅も画像に依存するため、読み込み前にサムネイルの寸法から幅を決める。
    &[width][height] {
      width: min(var(--thumbnail-width), 450px * var(--thumbnail-ratio), 600px);
    }
  }
}
.playIcon {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  margin: auto;
}
</style>
