<template>
  <router-link :to="channelLink">
    <div :class="$style.container">
      <div :class="$style.state">
        <AIcon v-if="hasAttachments" name="file" mdi :class="$style.icon" />
        <bdi
          class="markdown-inline-body"
          :class="$style.text"
          v-html="renderedContent"
        />
      </div>
      <div :class="$style.channelPath">
        {{ channelPath }}
      </div>
    </div>
  </router-link>
</template>

<script lang="ts" setup>
import { computed, ref, watchEffect } from 'vue'

import AIcon from '/@/components/UI/AIcon.vue'
import useChannelPath from '/@/composables/useChannelPath'
import useEnsureThread from '/@/composables/useEnsureThread'
import { renderInline } from '/@/lib/markdown/markdown'
import { getThreadDraftName } from '/@/lib/threadDraftName'
import type {
  MessageInputState,
  ThreadDraft
} from '/@/store/ui/messageInputStateStore'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

const props = defineProps<{
  channelId: ChannelId
  state: MessageInputState | ThreadDraft
  parentMessageId?: MessageId
}>()

useEnsureThread(() => (props.parentMessageId ? undefined : props.channelId))

const { channelIdToShortPathString, channelIdToLink } = useChannelPath()

const channelPath = computed(() => {
  const path = channelIdToShortPathString(props.channelId, true) ?? ''
  if (!props.parentMessageId) return path
  return [path, getThreadDraftName(props.state)].filter(Boolean).join('/')
})
const channelLink = computed(() => {
  const path = channelIdToLink(props.channelId) ?? ''
  return props.parentMessageId && path
    ? { path, query: { 'parent-message': props.parentMessageId } }
    : path
})
const hasAttachments = computed(() => props.state.attachments.length > 0)

const renderedContent = ref()
watchEffect(async () => {
  const { renderedText } = await renderInline(props.state.text)
  renderedContent.value = renderedText
})
</script>

<style lang="scss" module>
.container {
  cursor: pointer;
}
.state {
  @include color-ui-primary;
  display: flex;
}
.icon {
  flex-shrink: 0;
}
.text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  a {
    pointer-events: none;
  }
}
.channelPath {
  @include color-ui-secondary;
  @include size-caption;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
