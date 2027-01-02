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

import { usePostMessageTasks } from './composables/usePostMessageTasks'
import { useStartupSession } from './composables/useStartupSession'
import { useStartupTasks } from './composables/useStartupTasks'

const route = useRoute()
const query = computed(() => route.query)
const title = computed(() => getFirstQuery(query.value['title']) ?? undefined)
const text = computed(() => getFirstQuery(query.value['text']) ?? undefined)
const url = computed(() => getFirstQuery(query.value['url']) ?? undefined)

const tasks = useStartupTasks()
const { posting, picker } = usePostMessageTasks(tasks)
useStartupSession(tasks, () => tasks.start([...posting, ...picker]))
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
