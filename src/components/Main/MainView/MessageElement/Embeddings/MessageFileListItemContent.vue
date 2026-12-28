<template>
  <a
    :href="fileLink"
    :class="$style.container"
    :data-is-white="$boolAttr(isWhite)"
    @click="onFileLinkClick"
  >
    <FileDescription
      :file-id="fileId"
      :is-white="isWhite"
      is-ellipsis
      :class="$style.description"
    />
  </a>
</template>

<script lang="ts" setup>
import FileDescription from '/@/components/UI/FileDescription.vue'
import useFileMeta from '/@/composables/files/useFileMeta'

const props = withDefaults(
  defineProps<{
    fileId?: string
    isWhite?: boolean
  }>(),
  {
    fileId: '',
    isWhite: false
  }
)

const { fileLink, onFileLinkClick } = useFileMeta(props)
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  &[data-is-white] {
    @include color-common-text-white-primary;
  }
  width: 100%;
}
.description {
  padding: 0 16px;
}
</style>
