<template>
  <TimelineView
    ref="view"
    :timeline="timeline"
    :stage-latest="!entryMessageId"
    :entry-message-id="entryMessageId"
    @latest-visible="visibleId = $event"
  >
    <template #default="{ messageId, previousId }">
      <MessagesScrollerSeparator
        v-if="!compact && messageId === firstUnreadId"
        title="ここから未読"
        :class="$style.unreadSeparator"
      />
      <MessagesScrollerSeparator
        v-if="!compact && createdDate(messageId) !== createdDate(previousId)"
        :title="createdDate(messageId)"
        :class="$style.dateSeparator"
      />
      <MessageElement
        :class="$style.element"
        :message-id="messageId"
        :is-archived="isArchived"
        :show-thread-button="showThreadButton"
        :is-entry-message="messageId === entryMessageId"
        :pinned-user-id="pinnedUsers.get(messageId)"
      />
    </template>
  </TimelineView>
</template>

<script setup lang="ts">
import type { Pin } from '@traptitech/traq'

import { computed, onDeactivated, ref, useTemplateRef } from 'vue'

import { useChannelTimeline } from '/@/composables/message/useTimeline'
import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import { getFullDayString } from '/@/lib/basic/date'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import MessageElement from '../MessageElement/MessageElement.vue'
import MessagesScrollerSeparator from './MessagesScrollerSeparator.vue'
import TimelineView from './TimelineView.vue'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: MessageId
  pinnedMessages?: Pin[]
  compact?: boolean
  showThreadButton?: boolean
  isArchived?: boolean
}>()

const timeline = useChannelTimeline(props.channelId, props.entryMessageId)
const visibleId = ref<MessageId>()
const { firstUnreadId } = useTimelineReadState(props.channelId, () => {
  const { ids, hasNewer, synchronized } = timeline.state
  if (!synchronized || hasNewer) return { type: 'unknown' }

  const last = ids.at(-1)
  if (!last) return { type: 'empty' }
  if (last !== visibleId.value) return { type: 'unknown' }

  return { type: 'visible', id: last }
})

onDeactivated(() => {
  visibleId.value = undefined
})

const { messagesMap } = useMessagesStore()
const view = useTemplateRef('view')
const pinnedUsers = computed(
  () => new Map(props.pinnedMessages?.map(pin => [pin.message.id, pin.userId]))
)

const createdDate = (id?: MessageId) => {
  const message = id && messagesMap.value.get(id)

  return message ? getFullDayString(new Date(message.createdAt)) : ''
}

defineExpose({
  messageIds: computed(() => timeline.state.ids),
  scrollToLatest: () => view.value?.scrollToLatest(),
  farFromBottom: computed(() => view.value?.farFromBottom ?? false)
})
</script>

<style lang="scss" module>
.unreadSeparator {
  color: $theme-accent-notification-default;
}

.dateSeparator {
  @include color-ui-secondary;
}

.element {
  margin: 4px 0;
  contain: content;
}
</style>
