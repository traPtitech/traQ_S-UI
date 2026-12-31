import { ref } from 'vue'

import { createTestingPinia } from '@pinia/testing'

import useEditMessage from '/@/components/Main/MainView/MessageElement/composables/useEditMessage'
import { MESSAGE_MAX_LENGTH } from '/@/lib/validate'
import { useToastStore } from '/@/store/ui/toast'

const { mockEditMessage, mockDeleteMessage } = vi.hoisted(() => ({
  mockEditMessage: vi.fn(),
  mockDeleteMessage: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: {
    editMessage: mockEditMessage,
    deleteMessage: mockDeleteMessage
  }
}))

const finishEditing = vi.fn()

vi.mock('/@/store/ui/messageEditingStateStore', () => ({
  useMessageEditingStateStore: () => ({ finishEditing })
}))

const messageId = 'message-id'

const setup = (initialText: string, isPostingAttachment = false) => {
  createTestingPinia()
  const draft = { messageId, text: initialText }
  const { editMessage, cancel } = useEditMessage(
    draft,
    ref(isPostingAttachment)
  )
  const { addErrorToast } = useToastStore()

  return { draft, editMessage, cancel, addErrorToast }
}

describe('useEditMessage', () => {
  beforeEach(() => {
    finishEditing.mockClear()
    mockEditMessage.mockReset().mockResolvedValue(undefined)
    mockDeleteMessage.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('edits the message without asking for confirmation when the text is not empty', async () => {
    const { draft, editMessage } = setup('edited text')

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).toHaveBeenCalledWith(messageId, {
      content: 'edited text'
    })
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(finishEditing).toHaveBeenCalledWith(draft)
  })

  it('asks for confirmation and deletes the message when the text is empty', async () => {
    const { draft, editMessage } = setup('')
    vi.mocked(confirm).mockReturnValue(true)

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(finishEditing).toHaveBeenCalledWith(draft)
  })

  it('treats whitespace-only text as empty and asks for confirmation', async () => {
    const { draft, editMessage } = setup('   ')

    await editMessage()

    expect(confirm).toHaveBeenCalled()
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(finishEditing).toHaveBeenCalledWith(draft)
  })

  it('asks for confirmation before the length limit when the text is whitespace-only and too long', async () => {
    const { draft, editMessage } = setup(' '.repeat(MESSAGE_MAX_LENGTH + 1))

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(finishEditing).toHaveBeenCalledWith(draft)
  })

  it('does nothing while an attachment is being uploaded', async () => {
    const { editMessage } = setup('', true)

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(finishEditing).not.toHaveBeenCalled()
  })

  it('does nothing for a non-empty edit while an attachment is being uploaded', async () => {
    const { editMessage } = setup('edited text', true)

    await editMessage()

    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(finishEditing).not.toHaveBeenCalled()
  })

  it('does nothing when the deletion confirmation is cancelled', async () => {
    const { editMessage } = setup('')
    vi.mocked(confirm).mockReturnValue(false)

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(finishEditing).not.toHaveBeenCalled()
  })

  it('shows an error toast when the deletion fails', async () => {
    const { editMessage, addErrorToast } = setup('')
    mockDeleteMessage.mockRejectedValue(new Error('failed'))

    await editMessage()

    expect(finishEditing).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージの削除に失敗しました')
  })

  it('shows a length error and does not call the API when the text is too long', async () => {
    const { editMessage, addErrorToast } = setup(
      'a'.repeat(MESSAGE_MAX_LENGTH + 1)
    )

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(finishEditing).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージが長すぎます')
  })

  it('shows an error toast when editing fails', async () => {
    const { editMessage, addErrorToast } = setup('edited text')
    mockEditMessage.mockRejectedValue(new Error('failed'))

    await editMessage()

    expect(finishEditing).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージの編集に失敗しました')
  })

  it('finishes editing on cancel without calling the API', () => {
    const { draft, cancel } = setup('edited text')

    cancel()

    expect(finishEditing).toHaveBeenCalledWith(draft)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
  })
})
