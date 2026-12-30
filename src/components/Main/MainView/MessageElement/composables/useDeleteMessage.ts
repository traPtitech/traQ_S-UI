import type { Ref } from 'vue'
import { unref } from 'vue'

import apis from '/@/lib/apis'
import { useToastStore } from '/@/store/ui/toast'
import type { MessageId } from '/@/types/entity-ids'

type UseDeleteMessageOptions = {
  confirmText: string
  errorText: string
  successText?: string
}

const useDeleteMessage = (
  messageId: Ref<MessageId> | MessageId,
  options: UseDeleteMessageOptions
) => {
  const { addErrorToast, addInfoToast } = useToastStore()

  const deleteMessage = async (): Promise<boolean> => {
    if (!confirm(options.confirmText)) return false

    try {
      await apis.deleteMessage(unref(messageId))
      if (options.successText !== undefined) addInfoToast(options.successText)
      return true
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(options.errorText, e)

      addErrorToast(options.errorText)
      return false
    }
  }

  return { deleteMessage }
}

export default useDeleteMessage
