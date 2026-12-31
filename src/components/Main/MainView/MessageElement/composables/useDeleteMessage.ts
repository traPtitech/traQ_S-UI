import type { MaybeRef } from 'vue'
import { unref } from 'vue'

import useExecWithToast from '/@/composables/toast/useExecWithToast'
import apis from '/@/lib/apis'
import type { MessageId } from '/@/types/entity-ids'

type UseDeleteMessageOptions = {
  confirmText: string
  errorText: string
  successText?: string
}

const useDeleteMessage = (
  messageId: MaybeRef<MessageId>,
  options: UseDeleteMessageOptions
) => {
  const { execWithToast } = useExecWithToast()

  const deleteMessage = async (): Promise<boolean> => {
    if (!confirm(options.confirmText)) return false

    return execWithToast(options.successText, options.errorText, async () => {
      await apis.deleteMessage(unref(messageId))
    })
  }

  return { deleteMessage }
}

export default useDeleteMessage
