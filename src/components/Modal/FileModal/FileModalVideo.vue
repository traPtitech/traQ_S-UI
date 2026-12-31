<template>
  <div :class="$style.container">
    <div v-if="fileMeta" :class="$style.container">
      <div :class="$style.header">
        <FileModalContentHeader :file-id="fileMeta.id" is-white />
      </div>
      <video
        controls
        draggable="false"
        :src="fileRawPath"
        :poster="filePosterPath"
      />
      <div :class="$style.footer">
        <FileModalContentFooter :file-id="fileMeta.id" is-white />
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import FileModalContentFooter from '/@/components/Modal/FileModal/FileModalContentFooter.vue'
import FileModalContentHeader from '/@/components/Modal/FileModal/FileModalContentHeader.vue'
import useFileThumbnail from '/@/composables/files/useFileThumbnail'

const props = defineProps<{
  fileId: string
}>()

const {
  fileMeta,
  fileRawPath,
  imageThumbnailPath: filePosterPath
} = useFileThumbnail(props)
</script>

<style lang="scss" module>
.container {
  @include background-common-black;
  width: 100vw;
  height: 100vh;
  max-height: 100%;
  max-width: 60rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;

  video {
    display: block;
    max-width: 100%;
    min-height: min(96px, 100%);
    min-width: min(160px, 100%);
    object-fit: contain;
  }
}
.header {
  width: 100%;
  backdrop-filter: blur(4px);
  z-index: $z-index-file-modal-header;
  opacity: 0;
  transition: all 0.2s ease;
  flex-shrink: 0;

  .container:hover & {
    opacity: 1;
  }
}
.footer {
  width: 100%;
  backdrop-filter: blur(4px);
  z-index: $z-index-file-modal-footer;
  opacity: 0;
  transition: all 0.2s ease;
  flex-shrink: 0;

  .container:hover & {
    opacity: 1;
  }
}
</style>
