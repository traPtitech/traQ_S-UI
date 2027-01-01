import { mimeToFileType } from '/@/lib/basic/file'
import { getResizedFile } from '/@/lib/resize'
import type { MessageInputStateKey } from '/@/store/ui/messageInputStateStore'

import useMessageInputState from './useMessageInputState'

const useMessageInputStateAttachment = (
  channelId: MessageInputStateKey,
  onError: (message: string) => void
) => {
  const input = useMessageInputState(channelId)
  const { state } = input

  const addTextToLast = (text: string) => {
    state.text += state.text !== '' ? `\n${text}` : text
  }

  const addAttachment = async (file: File) => {
    try {
      const fileType = mimeToFileType(file.type)
      const attachmentFile = await getResizedFile(file)
      state.attachments.push({
        type: fileType,
        file: attachmentFile
      })
    } catch (e) {
      if (e instanceof Error) {
        onError(e.message)
      } else {
        onError('ファイルの処理に失敗しました')
      }
    }
  }

  const removeAttachmentAt = (index: number) => {
    if (0 <= index && index < state.attachments.length) {
      state.attachments.splice(index, 1)
    }
  }

  return {
    ...input,
    addTextToLast,
    addAttachment,
    removeAttachmentAt
  }
}

export default useMessageInputStateAttachment
