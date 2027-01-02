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
    :is-archived="isArchived"
  />
</template>

<script setup lang="ts">
import type { Pin } from '@traptitech/traq'

import { computed, useTemplateRef } from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import { useChannelsStore } from '/@/store/entities/channels'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import TimelineChannelMessages from './TimelineChannelMessages.vue'
import LegacyChannelMessages from './legacy/LegacyChannelMessages.vue'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: MessageId
  pinnedMessages?: Pin[]
  compact?: boolean
  showThreadButton?: boolean
}>()

const { featureFlags, restoring } = useFeatureFlagSettings()
const messages =
  useTemplateRef<
    InstanceType<typeof TimelineChannelMessages | typeof LegacyChannelMessages>
  >('messages')

const { channelsMap } = useChannelsStore()
const { threadsMap } = useThreadsStore()
const { syncMessageThreads } = useMessagesStore()

const isArchived = computed(
  () =>
    threadsMap.value.get(props.channelId)?.archived ??
    channelsMap.value.get(props.channelId)?.archived ??
    false
)

useMittListener(messageMitt, 'reconnect', () => {
  if (!props.showThreadButton || !messages.value) return

  void syncMessageThreads(messages.value.messageIds).catch(() => {
    // 次の再接続で再試行する。
  })
})

defineExpose({
  scrollToLatest: () => messages.value?.scrollToLatest(),
  farFromBottom: computed(() => messages.value?.farFromBottom ?? false)
})
</script>
