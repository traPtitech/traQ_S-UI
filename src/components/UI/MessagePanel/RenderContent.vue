<template>
  <div :class="[$style.container, lineClampContent ? $style.lineClamp : '']">
    <FileTypeIcon
      v-for="[fileType, isAnimatedImage] in fileTypes"
      :key="fileType"
      :class="$style.icon"
      :type="fileType"
      :size="20"
      :is-animated-image="isAnimatedImage"
    />
    <AIcon
      v-if="hasMessage"
      :class="$style.icon"
      name="comment-quote"
      mdi
      :size="20"
    />
    <bdi
      class="markdown-inline-body"
      :class="$style.content"
      v-html="renderedContent"
    />
  </div>
</template>

<script lang="ts">
import type { MarkdownRenderResult } from '@traptitech/traq-markdown-it'

import { computed, ref, watchEffect } from 'vue'

import type { AttachmentType } from '/@/lib/basic/file'
import { mimeToFileType } from '/@/lib/basic/file'
import { isFile } from '/@/lib/guard/embeddingOrUrl'
import { renderInline } from '/@/lib/markdown/markdown'
import { useFileMetadata } from '/@/queries/messageResources'

const getUniqueFileTypes = (fileTypes: Array<[AttachmentType, boolean]>) => {
  const res: Array<[AttachmentType, boolean]> = []

  const set = new Set<string>()
  const getKey = (fileType: [AttachmentType, boolean]) =>
    `${fileType[0]}${fileType[1]}`

  for (const fileType of fileTypes) {
    const key = getKey(fileType)
    if (set.has(key)) continue

    set.add(key)
    res.push(fileType)
  }
  return res
}
</script>

<script lang="ts" setup>
import AIcon from '/@/components/UI/AIcon.vue'
import FileTypeIcon from '/@/components/UI/FileTypeIcon.vue'

const props = withDefaults(
  defineProps<{
    content?: string
    lineClampContent?: boolean
  }>(),
  {
    content: '',
    lineClampContent: false
  }
)

const rendered = ref<MarkdownRenderResult>()
watchEffect(async () => {
  rendered.value = await renderInline(props.content)
})

const files = computed(() => rendered.value?.embeddings.filter(isFile) ?? [])

const metadata = useFileMetadata(() => files.value.map(file => file.id))

const fileTypes = computed(() =>
  getUniqueFileTypes(
    metadata.value.map(({ data: meta }) => {
      return [
        meta ? mimeToFileType(meta.mime) : 'file',
        meta?.isAnimatedImage ?? false
      ]
    })
  )
)
const hasMessage = computed(() =>
  rendered.value?.embeddings.some(e => e.type === 'message')
)
const renderedContent = computed(() => rendered.value?.renderedText)
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  @include size-body1;
  width: 100%;
  pointer-events: none;
}
.lineClamp {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow: clip;
}

.icon {
  vertical-align: middle;
}
.content {
  text-size-adjust: 100%;
  line-height: 1.2;
  word-break: break-all;
}
.icon + .icon,
.icon + .content {
  margin-left: 4px;
}
</style>
