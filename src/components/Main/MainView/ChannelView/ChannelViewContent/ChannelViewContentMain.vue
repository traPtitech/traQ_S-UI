<template>
  <div :class="$style.container">
    <ChannelMessages
      :key="channelId + ':' + (entryMessageId ?? '')"
      ref="messages"
      :channel-id="channelId"
      :entry-message-id="entryMessageId"
      :pinned-messages="pinnedMessages"
      :show-thread-button="showThreadButton"
    />
    <MessageInput
      :channel-id="channelId"
      :typing-users="typingUsers"
      :show-to-new-message-button="messages?.farFromBottom ?? false"
      @click-to-new-message-button="toNewMessage"
      @posted="onPosted"
    />
  </div>
</template>

<script lang="ts" setup>
import type { Pin } from '@traptitech/traq'

import { useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'

import useChannelPath from '/@/composables/useChannelPath'
import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import type { ChannelId, MessageId, UserId } from '/@/types/entity-ids'

import MessageInput from '../../MessageInput/MessageInput.vue'
import ChannelMessages from '../../MessagesScroller/ChannelMessages.vue'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: MessageId
  pinnedMessages: Pin[]
  typingUsers: UserId[]
  showThreadButton: boolean
}>()

const messages = useTemplateRef('messages')
const router = useRouter()
const { channelIdToLink } = useChannelPath()

const toNewMessage = () => {
  if (props.entryMessageId) {
    const link = channelIdToLink(props.channelId)
    if (link) void router.replace(link)
    return
  }

  messages.value?.scrollToLatest()
}

const { featureFlags } = useFeatureFlagSettings()
const onPosted = (target: ChannelId) => {
  if (
    featureFlags.value.message_scroll_anchor.enabled &&
    target === props.channelId
  ) {
    toNewMessage()
  }
}
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex: 1 1;
  flex-direction: column;
  position: relative;
  height: 100%;
  width: 100%;
}
</style>
