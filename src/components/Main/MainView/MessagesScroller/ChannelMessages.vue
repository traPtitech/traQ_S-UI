<template>
  <TimelineView
    ref="view"
    :timeline="timeline"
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
        :is-entry-message="messageId === entryMessageId"
        :pinned-user-id="pinnedUsers.get(messageId)"
      />
    </template>
  </TimelineView>
</template>

<script setup lang="ts">
import type { Pin } from '@traptitech/traq'

import { computed, useTemplateRef } from 'vue'

import { useChannelTimeline } from '/@/composables/message/useTimeline'
import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import { getFullDayString } from '/@/lib/basic/date'
import { useChannelsStore } from '/@/store/entities/channels'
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
}>()

const timeline = useChannelTimeline(props.channelId, props.entryMessageId)
const { visibleId, firstUnreadId } = useTimelineReadState(
  props.channelId,
  timeline.state
)
const { channelsMap } = useChannelsStore()
const { messagesMap } = useMessagesStore()
const view = useTemplateRef('view')
const isArchived = computed(
  () => channelsMap.value.get(props.channelId)?.archived ?? false
)
const pinnedUsers = computed(
  () => new Map(props.pinnedMessages?.map(pin => [pin.message.id, pin.userId]))
)

const createdDate = (id?: MessageId) => {
  const message = id && messagesMap.value.get(id)

  return message ? getFullDayString(new Date(message.createdAt)) : ''
}

defineExpose({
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
