import { ref } from 'vue'

import { createTestingPinia } from '@pinia/testing'

import useDeleteMessage from '/@/components/Main/MainView/MessageElement/composables/useDeleteMessage'
import { useToastStore } from '/@/store/ui/toast'

const { mockDeleteMessage } = vi.hoisted(() => ({
  mockDeleteMessage: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: {
    deleteMessage: mockDeleteMessage
  }
}))

const messageId = 'message-id'
const options = {
  confirmText: 'メッセージを削除しますか？',
  errorText: 'メッセージの削除に失敗しました'
}

const setup = (optionsOverride = {}, useRef = false) => {
  createTestingPinia()
  const { deleteMessage } = useDeleteMessage(
    useRef ? ref(messageId) : messageId,
    { ...options, ...optionsOverride }
  )
  const { addErrorToast, addInfoToast } = useToastStore()
  return { deleteMessage, addErrorToast, addInfoToast }
}

describe('useDeleteMessage', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockDeleteMessage.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks for confirmation and deletes the message', async () => {
    const { deleteMessage, addErrorToast, addInfoToast } = setup()

    await expect(deleteMessage()).resolves.toBe(true)

    expect(confirm).toHaveBeenCalledWith(options.confirmText)
    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
    expect(addErrorToast).not.toHaveBeenCalled()
    expect(addInfoToast).not.toHaveBeenCalled()
  })

  it('accepts a message id ref', async () => {
    const { deleteMessage } = setup({}, true)

    await expect(deleteMessage()).resolves.toBe(true)

    expect(mockDeleteMessage).toHaveBeenCalledWith(messageId)
  })

  it('returns false without calling the API when the confirmation is cancelled', async () => {
    vi.mocked(confirm).mockReturnValue(false)
    const { deleteMessage } = setup()

    await expect(deleteMessage()).resolves.toBe(false)

    expect(mockDeleteMessage).not.toHaveBeenCalled()
  })

  it('shows the error toast and returns false when deletion fails', async () => {
    mockDeleteMessage.mockRejectedValue(new Error('failed'))
    const { deleteMessage, addErrorToast } = setup()

    await expect(deleteMessage()).resolves.toBe(false)

    expect(addErrorToast).toHaveBeenCalledWith(options.errorText)
  })

  it('shows the success toast when successText is given', async () => {
    const { deleteMessage, addInfoToast } = setup({
      successText: 'メッセージを削除しました'
    })

    await expect(deleteMessage()).resolves.toBe(true)

    expect(addInfoToast).toHaveBeenCalledWith('メッセージを削除しました')
  })
})
