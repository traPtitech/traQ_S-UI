import type { Ref } from 'vue'

import apis from '/@/lib/apis'
import { countLength } from '/@/lib/basic/string'
import { MESSAGE_MAX_LENGTH } from '/@/lib/validate'
import { useToastStore } from '/@/store/ui/toast'

import useDeleteMessage from './useDeleteMessage'

const useEditMessage = (
  props: { messageId: string },
  text: Ref<string>,
  emit: (e: 'finishEditing') => void,
  isPostingAttachment?: Ref<boolean>
) => {
  const { addErrorToast } = useToastStore()
  const { deleteMessage } = useDeleteMessage(props.messageId, {
    confirmText: 'メッセージを削除しますか？',
    errorText: 'メッセージの削除に失敗しました'
  })

  const editMessage = async () => {
    // 添付ファイルのアップロード中は送信・削除しない
    if (isPostingAttachment?.value) return

    // 空文字列での編集は削除として扱うため、先に確認する
    if (text.value.trim() === '') {
      if (await deleteMessage()) emit('finishEditing')
      return
    }

    if (countLength(text.value) > MESSAGE_MAX_LENGTH) {
      addErrorToast('メッセージが長すぎます')
      return
    }

    try {
      await apis.editMessage(props.messageId, {
        content: text.value
      })
      emit('finishEditing')
    } catch {
      addErrorToast('メッセージの編集に失敗しました')
    }
  }
  const cancel = () => {
    emit('finishEditing')
  }
  return { editMessage, cancel }
}

export default useEditMessage
