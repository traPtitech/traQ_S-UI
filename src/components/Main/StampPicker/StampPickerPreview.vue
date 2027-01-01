<template>
  <div :class="$style.container">
    <div :class="$style.wrapper">
      <MarkdownContent v-if="rendered" :content="rendered" />
    </div>
    <div :class="$style.previewText">
      {{ previewText }}
    </div>
  </div>
</template>

<script lang="ts" setup>
import type { AnimeEffect, SizeEffect } from '@traptitech/traq-markdown-it'

import { computed } from 'vue'

import { computedAsync } from '@vueuse/core'

import MarkdownContent from '/@/components/UI/MarkdownContent.vue'
import { constructStampString } from '/@/lib/markdown/constructStampString'
import { render } from '/@/lib/markdown/markdown'
import { useStampsStore } from '/@/store/entities/stamps'
import type { StampId } from '/@/types/entity-ids'

const props = defineProps<{
  stampId: StampId | undefined
  sizeEffect: SizeEffect | undefined
  animeEffects: AnimeEffect[]
}>()

const { stampsMap } = useStampsStore()

const previewText = computed(() => {
  if (!props.stampId) return ''

  const stampName = stampsMap.value.get(props.stampId)?.name
  if (!stampName) return ''

  return constructStampString(stampName, props.sizeEffect, props.animeEffects)
})

const rendered = computedAsync(async () => {
  if (!previewText.value) return ''

  return (await render(previewText.value)).renderedText
}, '')
</script>

<style lang="scss" module>
.container {
  display: flex;
  align-items: center;
  padding: 4px;
}

.wrapper {
  display: flex;
  justify-content: center;
  align-items: center;
  width: 32px;
  height: 32px;
  margin: 4px;
  flex-shrink: 0;
  overflow: hidden;
}

.previewText {
  @include color-ui-primary;
  white-space: nowrap;
  overflow-x: auto;
}
</style>
