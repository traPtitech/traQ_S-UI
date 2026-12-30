<template>
  <component
    :is="
      featureFlags.message_scroll_anchor.enabled
        ? TimelineChannelMessages
        : LegacyChannelMessages
    "
    v-if="!restoring"
    ref="messages"
    v-bind="props"
  />
</template>

<script setup lang="ts">
import type { Pin } from '@traptitech/traq'

import { computed, useTemplateRef } from 'vue'

import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import TimelineChannelMessages from './TimelineChannelMessages.vue'
import LegacyChannelMessages from './legacy/LegacyChannelMessages.vue'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: MessageId
  pinnedMessages?: Pin[]
  compact?: boolean
}>()

const { featureFlags, restoring } = useFeatureFlagSettings()
const messages =
  useTemplateRef<
    InstanceType<typeof TimelineChannelMessages | typeof LegacyChannelMessages>
  >('messages')

defineExpose({
  scrollToLatest: () => messages.value?.scrollToLatest(),
  farFromBottom: computed(() => messages.value?.farFromBottom ?? false)
})
</script>
