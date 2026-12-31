<template>
  <div :class="$style.container">
    <ScrollLoadingBar :class="$style.loadingBar" :show="isLoading" />
    <MessagesScroller
      ref="scrollerRef"
      :message-ids="messageIds"
      :is-reached-end="isReachedEnd"
      :is-reached-latest="isReachedLatest"
      :is-loading="isLoading"
      :entry-message-id="entryMessageId"
      :last-loading-direction="lastLoadingDirection"
      @request-load-former="onLoadFormerMessagesRequest"
      @request-load-latter="onLoadLatterMessagesRequest"
      @scroll-passive="updateDistanceFromLatest"
    >
      <template
        #default="{ messageId, index, onChangeHeight, onEntryMessageLoaded }"
      >
        <MessagesScrollerSeparator
          v-if="!compact && messageId === firstUnreadMessageId"
          title="ここから未読"
          :class="$style.unreadSeparator"
        />
        <MessagesScrollerSeparator
          v-if="
            !compact &&
            createdDate(messageId) !== createdDate(messageIds[index - 1])
          "
          :title="createdDate(messageId)"
          :class="$style.dateSeparator"
        />
        <MessageElement
          :class="$style.element"
          :message-id="messageId"
          :is-archived="isArchived"
          :is-entry-message="messageId === entryMessageId"
          :pinned-user-id="messagePinnedUserMap.get(messageId)"
          @change-height="onChangeHeight"
          @entry-message-loaded="onEntryMessageLoaded"
        />
      </template>
    </MessagesScroller>
  </div>
</template>

<script lang="ts" setup>
import type { Pin } from '@traptitech/traq'

import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import MessageElement from '/@/components/Main/MainView/MessageElement/MessageElement.vue'
import MessagesScrollerSeparator from '/@/components/Main/MainView/MessagesScroller/MessagesScrollerSeparator.vue'
import useFetchLimit from '/@/components/Main/MainView/MessagesScroller/composables/useFetchLimit'
import MessagesScroller, {
  type MessageScrollerInstance
} from '/@/components/Main/MainView/MessagesScroller/legacy/LegacyMessagesScroller.vue'
import ScrollLoadingBar from '/@/components/Main/MainView/ScrollLoadingBar.vue'
import { getFullDayString } from '/@/lib/basic/date'
import { unrefElement } from '/@/lib/dom/unrefElement'
import { useChannelsStore } from '/@/store/entities/channels'
import { useMessagesStore } from '/@/store/entities/messages'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import useChannelMessageFetcher from '../../ChannelView/ChannelViewContent/composables/useChannelMessageFetcher'

const props = defineProps<{
  channelId: ChannelId
  entryMessageId?: MessageId
  pinnedMessages?: Pin[]
  compact?: boolean
}>()

/** 一つのメッセージの最低の高さ (CSSに依存) */
const MESSAGE_HEIGHT = 60

const scrollerRef = shallowRef<MessageScrollerInstance>()
const limit = useFetchLimit(scrollerRef, MESSAGE_HEIGHT)

const {
  messageIds,
  isReachedEnd,
  isReachedLatest,
  isLoading,
  lastLoadingDirection,
  firstUnreadId: firstUnreadMessageId,
  loadLatestMessages,
  onLoadFormerMessagesRequest,
  onLoadLatterMessagesRequest
} = useChannelMessageFetcher(props, limit)

const { messagesMap } = useMessagesStore()

const createdDate = (id?: MessageId) => {
  const message = id && messagesMap.value.get(id)
  if (!message) {
    return ''
  }

  return getFullDayString(new Date(message.createdAt))
}

const { channelsMap } = useChannelsStore()
const isArchived = computed(
  () => channelsMap.value.get(props.channelId)?.archived ?? false
)
const messagePinnedUserMap = computed(
  () => new Map(props.pinnedMessages?.map(pin => [pin.message.id, pin.userId]))
)

const isFarFromLatest = ref(false)
const farFromBottom = computed(
  () => isFarFromLatest.value || (!isLoading.value && !isReachedLatest.value)
)

const updateDistanceFromLatest = () => {
  const element = unrefElement(scrollerRef)
  if (!element) return

  const { scrollTop, scrollHeight, clientHeight } = element
  isFarFromLatest.value = scrollHeight - 2 * clientHeight > scrollTop
}

watch(
  [messageIds, () => messageIds.value.length],
  () => {
    if (lastLoadingDirection.value === 'latter') updateDistanceFromLatest()
  },
  { flush: 'post' }
)

const { addErrorToast } = useToastStore()

const scrollToLatest = async () => {
  const channelId = props.channelId

  try {
    if (!(await loadLatestMessages())) return
  } catch {
    if (props.channelId === channelId && scrollerRef.value) {
      addErrorToast('最新メッセージを取得できませんでした')
    }

    return
  }

  await nextTick()
  if (props.channelId !== channelId) return

  const element = unrefElement(scrollerRef)
  if (!element) return

  element.scrollTo({ top: element.scrollHeight })
  updateDistanceFromLatest()
}

defineExpose({ scrollToLatest, farFromBottom })
</script>

<style lang="scss" module>
.container {
  display: flex;
  flex: 1 1;
  flex-direction: column;
  position: relative;
  height: 100%;
  min-height: 0;
  width: 100%;
}

.loadingBar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 12px;
  z-index: $z-index-message-loading;
}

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
