<template>
  <div :class="$style.container">
    <ShareTargetComponent :title="title" :text="text" :url="url" />
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import ShareTargetComponent from '/@/components/ShareTarget/ShareTarget.vue'
import { getFirstQuery } from '/@/lib/basic/url'

import useRequireLogin from './composables/useRequireLogin'

const route = useRoute()
const query = computed(() => route.query)
const title = computed(() => getFirstQuery(query.value['title']) ?? undefined)
const text = computed(() => getFirstQuery(query.value['text']) ?? undefined)
const url = computed(() => getFirstQuery(query.value['url']) ?? undefined)

useRequireLogin()
</script>

<style lang="scss" module>
.container {
  @include background-secondary;
  width: 100vw;
  height: 100%;
  display: flex;
  overflow: auto;
  scrollbar-gutter: stable;
  padding: 48px 16px;
}
</style>
