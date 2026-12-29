<template>
  <MessagesScroller
    v-if="featureFlags.message_scroll_anchor.enabled"
    :key="entryMessageId"
    ref="inner"
    v-bind="props"
  >
    <template #default="{ messageId }">
      <slot
        :message-id="messageId"
        :on-change-height="undefined"
        :on-entry-message-loaded="undefined"
      />
    </template>
  </MessagesScroller>
  <LegacyMessagesScroller v-else ref="inner" v-bind="props">
    <template #default="slotProps">
      <slot v-bind="slotProps" />
    </template>
  </LegacyMessagesScroller>
</template>

<script lang="ts">
export type { MessageScrollerInstance } from './MessagesScroller.vue'
</script>

<script setup lang="ts">
import { computed, shallowRef } from 'vue'

import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'

import MessagesScroller, {
  type MessageScrollerInstance
} from './MessagesScroller.vue'
import LegacyMessagesScroller from './legacy/LegacyMessagesScroller.vue'
import type { MessageScrollerProps } from './messageScrollerProps'

const props = defineProps<MessageScrollerProps>()
const { featureFlags } = useFeatureFlagSettings()
const inner = shallowRef<MessageScrollerInstance>()

defineExpose({ $el: computed(() => inner.value?.$el) })
</script>
