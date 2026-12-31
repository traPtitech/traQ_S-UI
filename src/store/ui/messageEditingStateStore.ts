import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { useMessagesStore } from '/@/store/entities/messages'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { MessageId } from '/@/types/entity-ids'

export interface MessageDraft {
  messageId: MessageId
  text: string
}

const useMessageEditingStateStorePinia = defineStore(
  'ui/messageEditingStateStore',
  () => {
    const route = useRoute()

    const { messagesMap } = useMessagesStore()
    const draft = ref<MessageDraft>()
    const editingMessageId = computed(() => draft.value?.messageId)

    const startEditing = (messageId: MessageId) => {
      if (editingMessageId.value === messageId) return

      const message = messagesMap.value.get(messageId)
      if (!message) return

      draft.value = { messageId, text: message.content }
    }

    const finishEditing = (current: MessageDraft) => {
      // 保存中に別の編集を始めた場合は、その下書きを残す。
      if (draft.value === current) draft.value = undefined
    }

    watch(
      () => route.path,
      () => {
        draft.value = undefined
      }
    )

    return { draft, editingMessageId, startEditing, finishEditing }
  }
)

export const useMessageEditingStateStore = convertToRefsStore(
  useMessageEditingStateStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useMessageEditingStateStorePinia, import.meta.hot)
  )
}
