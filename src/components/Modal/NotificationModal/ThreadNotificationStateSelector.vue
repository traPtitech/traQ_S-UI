<template>
  <div ref="container" tabindex="-1">
    <p v-if="refreshState === 'loading'" role="status">通知設定を読み込み中…</p>
    <div v-else-if="refreshState === 'error'">
      <p role="alert">通知設定を取得できませんでした</p>
      <FormButton type="secondary" label="再試行" compact @click="retry()" />
    </div>
    <template v-else>
      <NotificationStateSelectorItem
        v-for="option in threadSubscriptionLevels"
        :key="option"
        :class="$style.item"
        :subscription-level="option"
        :is-selected="option === level"
        :disabled="disabled"
        @click="save(option)"
      />
    </template>
  </div>
</template>

<script lang="ts" setup>
import { onMounted, ref, useTemplateRef } from 'vue'

import FormButton from '/@/components/UI/FormButton.vue'
import useThreadSubscriptionState, {
  threadSubscriptionLevels
} from '/@/composables/subscription/useThreadSubscriptionState'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import type { ThreadChannelId } from '/@/types/entity-ids'

import NotificationStateSelectorItem from './NotificationStateSelectorItem.vue'

const props = defineProps<{ channelId: ThreadChannelId }>()
const { fetchThreadSubscription } = useSubscriptionStore()
const { level, disabled, save } = useThreadSubscriptionState(
  () => props.channelId
)
const container = useTemplateRef('container')
const refreshState = ref<'loading' | 'ready' | 'error'>('loading')

const refresh = async () => {
  refreshState.value = 'loading'
  try {
    await fetchThreadSubscription(props.channelId)
    refreshState.value = 'ready'
  } catch {
    refreshState.value = 'error'
  }
}

const retry = () => {
  container.value?.focus()
  void refresh()
}

onMounted(() => {
  container.value?.focus()
  void refresh()
})
</script>

<style lang="scss" module>
.item {
  margin: 16px 0;
}
</style>
