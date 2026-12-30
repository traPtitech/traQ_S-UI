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

const messageId = 'message-id'

const setup = (initialText: string, isPostingAttachment = false) => {
  createTestingPinia()
  const text = ref(initialText)
  const postingAttachment = ref(isPostingAttachment)
  const emit = vi.fn()
  const { editMessage, cancel } = useEditMessage(
    { messageId },
    text,
    emit,
    postingAttachment
  )
  const { addErrorToast } = useToastStore()
  return { text, emit, editMessage, cancel, addErrorToast, postingAttachment }
}

describe('useEditMessage', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockEditMessage.mockReset().mockResolvedValue(undefined)
    mockDeleteMessage.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('edits the message without asking for confirmation when the text is not empty', async () => {
    const { emit, editMessage } = setup('edited text')

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).toHaveBeenCalledWith(messageId, {
      content: 'edited text'
    })
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('finishEditing')
  })

  it('asks for confirmation and deletes the message when the text is empty', async () => {
    const { emit, editMessage } = setup('')
    vi.mocked(confirm).mockReturnValue(true)

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('finishEditing')
  })

  it('treats whitespace-only text as empty and asks for confirmation', async () => {
    const { emit, editMessage } = setup('   ')

    await editMessage()

    expect(confirm).toHaveBeenCalled()
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('finishEditing')
  })

  it('asks for confirmation before the length limit when the text is whitespace-only and too long', async () => {
    const { emit, editMessage } = setup(' '.repeat(MESSAGE_MAX_LENGTH + 1))

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('finishEditing')
  })

  it('does nothing while an attachment is being uploaded', async () => {
    const { emit, editMessage } = setup('', true)

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })

  it('does nothing for a non-empty edit while an attachment is being uploaded', async () => {
    const { emit, editMessage } = setup('edited text', true)

    await editMessage()

    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })

  it('does nothing when the deletion confirmation is cancelled', async () => {
    const { emit, editMessage } = setup('')
    vi.mocked(confirm).mockReturnValue(false)

    await editMessage()

    expect(confirm).toHaveBeenCalledWith('メッセージを削除しますか？')
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })

  it('shows an error toast when the deletion fails', async () => {
    const { emit, editMessage, addErrorToast } = setup('')
    mockDeleteMessage.mockRejectedValue(new Error('failed'))

    await editMessage()

    expect(emit).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージの削除に失敗しました')
  })

  it('shows a length error and does not call the API when the text is too long', async () => {
    const { emit, editMessage, addErrorToast } = setup(
      'a'.repeat(MESSAGE_MAX_LENGTH + 1)
    )

    await editMessage()

    expect(confirm).not.toHaveBeenCalled()
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージが長すぎます')
  })

  it('shows an error toast when editing fails', async () => {
    const { emit, editMessage, addErrorToast } = setup('edited text')
    mockEditMessage.mockRejectedValue(new Error('failed'))

    await editMessage()

    expect(emit).not.toHaveBeenCalled()
    expect(addErrorToast).toHaveBeenCalledWith('メッセージの編集に失敗しました')
  })

  it('emits finishEditing on cancel without calling the API', () => {
    const { emit, cancel } = setup('edited text')

    cancel()

    expect(emit).toHaveBeenCalledWith('finishEditing')
    expect(mockEditMessage).not.toHaveBeenCalled()
    expect(mockDeleteMessage).not.toHaveBeenCalled()
  })
})
