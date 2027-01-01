import type { Ref } from 'vue'

import apis from '/@/lib/apis'
import { countLength } from '/@/lib/basic/string'
import { MESSAGE_MAX_LENGTH } from '/@/lib/validate'
import {
  type MessageDraft,
  useMessageEditingStateStore
} from '/@/store/ui/messageEditingStateStore'
import { useToastStore } from '/@/store/ui/toast'

import useDeleteMessage from './useDeleteMessage'

const useEditMessage = (
  draft: MessageDraft,
  isPostingAttachment: Ref<boolean>
) => {
  const { finishEditing } = useMessageEditingStateStore()
  const { addErrorToast } = useToastStore()
  const { deleteMessage } = useDeleteMessage(draft.messageId, {
    confirmText: 'メッセージを削除しますか？',
    errorText: 'メッセージの削除に失敗しました'
  })

  const editMessage = async () => {
    // 添付ファイルのアップロード中は送信・削除しない
    if (isPostingAttachment.value) return

    const content = draft.text
    if (content.trim() === '') {
      if (await deleteMessage()) finishEditing(draft)

      return
    }

    if (countLength(content) > MESSAGE_MAX_LENGTH) {
      addErrorToast('メッセージが長すぎます')

      return
    }

    try {
      await apis.editMessage(draft.messageId, { content })

      if (draft.text === content) finishEditing(draft)
    } catch {
      addErrorToast('メッセージの編集に失敗しました')
    }
  }

  const cancel = () => {
    finishEditing(draft)
  }

  return { editMessage, cancel }
}

export default useEditMessage
