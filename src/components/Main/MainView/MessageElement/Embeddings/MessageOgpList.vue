<template>
  <div :class="$style.container" :data-layout-pending="pending || undefined">
    <MessageOgpListItem
      v-for="(item, index) in ogpItems"
      :key="`${item.url}-${index}`"
      :class="$style.item"
      :url="item.url"
      :ogp-data="item.ogpData"
    />
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

import { useQueries } from '@tanstack/vue-query'

import { ogpOptions } from '/@/queries/messageResources'

import MessageOgpListItem from './MessageOgpListItem.vue'

const props = withDefaults(
  defineProps<{
    externalUrls?: string[]
  }>(),
  {
    externalUrls: () => []
  }
)

const queries = useQueries({
  queries: computed(() => props.externalUrls.map(ogpOptions))
})
const pending = computed(() => queries.value.some(query => query.isPending))

const ogpItems = computed(() =>
  queries.value.flatMap(({ data }, index) => {
    const url = props.externalUrls[index]
    return url && data?.title ? [{ url, ogpData: data }] : []
  })
)
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex-direction: column;
}
.item {
  // アイテムが消える可能性があるのでこちらにmarginをつける
  &:first-child {
    margin-top: 1rem;
  }
  &:not(:last-child) {
    margin-bottom: 1rem;
  }
}
</style>
