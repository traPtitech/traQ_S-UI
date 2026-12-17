<template>
  <div :class="$style.container" :aria-busy="pending">
    <UserIcon :class="$style.userIcon" :user-id="message.userId" :size="40" />
    <MessageHeader
      :class="$style.messageHeader"
      :user-id="message.userId"
      :created-at="message.createdAt"
      :updated-at="message.updatedAt"
    />
    <div :class="$style.messageContents">
      <MarkdownContent
        v-show="!isEditing"
        :content="renderedContent"
        :get-expanded-code-blocks="getExpandedCodeBlocks"
      />
      <MessageEditor
        v-if="isEditing"
        :raw-content="message.content"
        :message-id="messageId"
        :channel-id="message.channelId"
        @finish-editing="finishEditing"
      />
      <template v-if="showEmbeddings !== false">
        <MessageQuoteList
          v-if="quoteMessageIds.length > 0"
          :class="$style.messageEmbeddingsList"
          :parent-message-channel-id="message.channelId"
          :message-ids="quoteMessageIds"
        />
        <MessageFileList
          v-if="fileIds.length > 0"
          :class="$style.messageEmbeddingsList"
          :channel-id="message.channelId"
          :file-ids="fileIds"
        />
        <MessageOgpList
          v-if="externalUrls.length > 0"
          :external-urls="externalUrls"
        />
      </template>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, inject } from 'vue'

import MarkdownContent from '/@/components/UI/MarkdownContent.vue'
import UserIcon from '/@/components/UI/UserIcon.vue'
import {
  showMessageEmbeddings,
  useRenderedMessage
} from '/@/composables/message/useRenderedMessage'
import { useMessagesStore } from '/@/store/entities/messages'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'
import type { MessageId } from '/@/types/entity-ids'

import MessageFileList from './Embeddings/MessageFileList.vue'
import MessageOgpList from './Embeddings/MessageOgpList.vue'
import MessageQuoteList from './Embeddings/MessageQuoteList.vue'
import MessageEditor from './MessageEditor.vue'
import MessageHeader from './MessageHeader.vue'

const props = defineProps<{
  messageId: MessageId
}>()

const showEmbeddings = inject(showMessageEmbeddings, undefined)
const { messagesMap } = useMessagesStore()
// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
const message = computed(() => messagesMap.value.get(props.messageId)!)

const { editingMessageId } = useMessageEditingStateStore()
const isEditing = computed(() => props.messageId === editingMessageId.value)
const finishEditing = () => {
  editingMessageId.value = undefined
}

const {
  content: renderedContent,
  getExpandedCodeBlocks,
  pending,
  quoteMessageIds,
  fileIds,
  externalUrls
} = useRenderedMessage(props)
</script>

<style lang="scss" module>
.container {
  display: grid;
  grid-template:
    'user-icon message-header'
    'user-icon message-contents'
    '......... message-contents';
  grid-template-rows: 20px auto 1fr;
  grid-template-columns: 42px 1fr;
  width: 100%;
  min-width: 0;
}

.userIcon {
  grid-area: user-icon;
  margin-top: 2px;
}

.messageHeader {
  grid-area: message-header;
  padding-left: 8px;
}

.messageContents {
  grid-area: message-contents;
  padding-top: 4px;
  padding-left: 8px;
  min-width: 0;
}

.messageEmbeddingsList {
  margin-top: 16px;
}
</style>
