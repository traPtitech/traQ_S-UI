<template>
  <ContextMenuContainer :position="position" @close="close">
    <div :class="$style.container">
      <span
        v-if="isPinned && !isMinimum"
        :class="$style.text"
        @click="withClose(removePinned)"
      >
        ピン留めを外す
      </span>
      <span
        v-else-if="!isMinimum"
        :class="$style.text"
        @click="withClose(addPinned)"
      >
        ピン留め
      </span>
      <span :class="$style.text" @click="withClose(showClipCreateModal)">
        クリップ
      </span>
      <span
        v-if="isMine && !isMinimum"
        :class="$style.text"
        @click="withClose(editMessage)"
      >
        編集
      </span>
      <span :class="$style.text" @click="withClose(copyLink)">
        メッセージリンクをコピー
      </span>
      <span
        v-if="enableSearch"
        :class="$style.text"
        @click="withClose(searchLink)"
      >
        引用を検索
      </span>
      <span
        v-if="showWidgetCopyButton"
        :class="$style.text"
        @click="withClose(copyEmbedded)"
      >
        メッセージを埋め込む
      </span>
      <span :class="$style.text" @click="withClose(copyMd)">
        Markdownをコピー
      </span>
      <span
        v-if="isMine && !isMinimum"
        :class="$style.text"
        @click="withClose(deleteMessage)"
      >
        削除
      </span>
    </div>
  </ContextMenuContainer>
</template>

<script lang="ts">
import type { Ref } from 'vue'
import { computed, toRef } from 'vue'

import useCopyLink from '/@/composables/contextMenu/useCopyLink'
import usePinToggler from '/@/composables/contextMenu/usePinToggler'
import useSearchLink from '/@/composables/contextMenu/useSearchLink'
import { useCloseOnMainViewInactive } from '/@/composables/mainView/useMainViewActivity'
import useExecWithToast from '/@/composables/toast/useExecWithToast'
import apis from '/@/lib/apis'
import type { Point } from '/@/lib/basic/point'
import { restoreEmbeddingLabels } from '/@/lib/markdown/internalLinkUnembedder'
import { copyMessageParts } from '/@/lib/referenceInput/clipboard'
import { parseInput } from '/@/lib/references'
import { useMeStore } from '/@/store/domain/me'
import { useMessagesStore } from '/@/store/entities/messages'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'
import { useModalStore } from '/@/store/ui/modal'
import type { MessageId } from '/@/types/entity-ids'
import type { MaybePromise } from '/@/types/utility'

const useMessageChanger = (messageId: Ref<MessageId>) => {
  const { execWithToast } = useExecWithToast()
  const { editingMessageId } = useMessageEditingStateStore()

  const editMessage = () => {
    editingMessageId.value = messageId.value
  }
  const deleteMessage = () => {
    if (!confirm('本当にメッセージを削除しますか？')) return

    execWithToast(
      'メッセージを削除しました',
      'メッセージの削除に失敗しました',
      async () => {
        await apis.deleteMessage(messageId.value)
      }
    )
  }

  return { editMessage, deleteMessage }
}

const useCopyMd = (messageId: Ref<MessageId>) => {
  const { messagesMap } = useMessagesStore()
  const { execWithToast } = useExecWithToast()

  const copyMd = async () => {
    const content = messagesMap.value.get(messageId.value)?.content ?? ''
    const replacedContent = restoreEmbeddingLabels(content)

    await execWithToast(
      'Markdown をコピーしました',
      'Markdown のコピーに失敗しました',
      () => copyMessageParts(parseInput(content, 'message'), replacedContent)
    )
  }

  return { copyMd }
}

const useShowClipCreateModal = (messageId: Ref<MessageId>) => {
  const { pushModal } = useModalStore()
  const showClipCreateModal = () => {
    pushModal({
      type: 'clip-create',
      messageId: messageId.value
    })
  }
  return { showClipCreateModal }
}
</script>

<script lang="ts" setup>
import ContextMenuContainer from '/@/components/UI/ContextMenuContainer.vue'

const props = withDefaults(
  defineProps<{
    position: Point
    messageId: MessageId
    isMinimum?: boolean
  }>(),
  {
    isMinimum: false
  }
)

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { showWidgetCopyButton, enableSearch } = window.traQConfig

const messageId = toRef(props, 'messageId')
const { myId } = useMeStore()
const { messagesMap } = useMessagesStore()

const isPinned = computed(() => messagesMap.value.get(messageId.value)?.pinned)
const isMine = computed(
  () => messagesMap.value.get(messageId.value)?.userId === myId.value
)

const { copyLink, copyEmbedded } = useCopyLink(messageId)
const { searchLink } = useSearchLink(messageId)
const { copyMd } = useCopyMd(messageId)
const { addPinned, removePinned } = usePinToggler(messageId)
const { editMessage, deleteMessage } = useMessageChanger(messageId)
const { showClipCreateModal } = useShowClipCreateModal(messageId)

const close = () => {
  emit('close')
}
useCloseOnMainViewInactive(close)

const withClose = async (func: () => MaybePromise<void>) => {
  await func()
  close()
}
</script>

<style lang="scss" module>
.container {
  @include color-ui-secondary;
  display: grid;
  padding: 8px 16px;
  contain: content;
}

.text {
  margin: 0 -8px;
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;

  &:hover {
    @include background-secondary;
  }
}
</style>
