import { createApp, reactive, ref } from 'vue'

import { createTestingPinia } from '@pinia/testing'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { vi } from 'vitest'

import usePostMessage, {
  createContent
} from '/@/components/Main/MainView/MessageInput/composables/usePostMessage'
import { postPreparationKey } from '/@/composables/messageInputState/postPreparation'
import { nilUuid } from '/@/lib/basic/uuid'
import { useChannelsStore } from '/@/store/entities/channels'

const EMBEDDING_ORIGIN = 'https://q.example.com'

vi.mock('/@/lib/markdown/markdown', () => ({
  isEmbeddedLink: vi.fn((text: string) => {
    try {
      const url = new URL(text)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  })
}))

const groupsReady = ref(true)
const stampsReady = ref(true)
const usersReady = ref(true)
const channelsReady = ref(true)
const draft = reactive({ text: 'hello', attachments: [] as { file: File }[] })
const { send, upload, toast, clearState, getChannels, getChannel, socket } =
  await vi.hoisted(async () => ({
    send: vi.fn(),
    upload: vi.fn(),
    toast: vi.fn(),
    clearState: vi.fn(),
    getChannels: vi.fn(),
    getChannel: vi.fn(),
    socket: (await import('mitt')).default<{
      CHANNEL_UPDATED: { id: string }
    }>()
  }))
vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))
vi.mock('/@/lib/apis', () => ({
  default: { postMessage: send, postFile: upload, getChannels, getChannel },
  buildFilePathForPost: (id: string) => 'file/' + id
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast: toast })
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: () => ({ stampsAvailable: stampsReady })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersAvailable: usersReady })
}))
vi.mock('/@/store/entities/groups', () => ({
  useGroupsStore: () => ({ userGroupsAvailable: groupsReady })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: vi.fn(() => ({
    channelsAvailable: channelsReady,
    isChannelUpdating: () => false,
    channelsMap: { value: new Map() }
  }))
}))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({ channelIdToShortPathString: (id: string) => id })
}))
vi.mock('/@/composables/messageInputState/useMessageInputStateStatic', () => ({
  default: () => ({
    getMessageInputState: () => ({
      state: draft,
      isEmpty: draft.text === '' && draft.attachments.length === 0,
      clearState
    })
  })
}))
vi.mock('/@/lib/markdown/internalLinkEmbedder', () => ({
  replace: (text: string) => text
}))

describe('post readiness', () => {
  const setup = (channelId = ref('channel')) => {
    const failed = ref(false)
    const retry = vi.fn()
    const app = createApp({})
    app.provide(postPreparationKey, { hasFailed: () => failed.value, retry })
    const state = app.runWithContext(() => usePostMessage(channelId))

    return { ...state, failed, retry }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    draft.text = 'hello'
    draft.attachments = []
    stampsReady.value =
      groupsReady.value =
      usersReady.value =
      channelsReady.value =
        true
  })

  it.each([
    ['groups', groupsReady],
    ['stamps', stampsReady],
    ['users', usersReady],
    ['channels', channelsReady]
  ] as const)(
    'keeps the draft until %s are ready and the user resends',
    async (_, missing) => {
      missing.value = false
      const {
        postMessage,
        canPostMessage,
        postReadiness,
        isPosting,
        failed,
        retry,
        retryPreparation
      } = setup()
      expect(postReadiness.value).toBe('loading')
      expect(canPostMessage.value).toBe(false)
      await expect(postMessage()).resolves.toBe(false)
      expect(toast).not.toHaveBeenCalled()
      expect(isPosting.value).toBe(false)

      failed.value = true
      expect(postReadiness.value).toBe('failed')
      retryPreparation?.()
      expect(retry).toHaveBeenCalledOnce()
      draft.text = 'edited'
      missing.value = true
      await Promise.resolve()
      expect(postReadiness.value).toBe('ready')
      expect(canPostMessage.value).toBe(true)
      expect(send).not.toHaveBeenCalled()
      expect(clearState).not.toHaveBeenCalled()

      const posting = postMessage()
      expect(isPosting.value).toBe(true)
      expect(canPostMessage.value).toBe(false)
      await expect(postMessage()).resolves.toBe(false)
      await expect(posting).resolves.toBe(true)
      expect(send).toHaveBeenCalledExactlyOnceWith('channel', {
        content: 'edited'
      })
      expect(clearState).toHaveBeenCalledOnce()
      expect(isPosting.value).toBe(false)
    }
  )

  const setupDestinationUpdate = async () => {
    const { useChannelsStore: createStore } = await vi.importActual<{
      useChannelsStore: typeof useChannelsStore
    }>('/@/store/entities/channels')
    const pinia = createPinia()
    const store = createStore(pinia)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    onTestFinished(() => {
      confirm.mockRestore()
      disposePinia(pinia)
      socket.all.clear()
    })

    const channel = {
      id: 'channel',
      parentId: null,
      children: [],
      force: false
    }
    const other = { ...channel, id: 'other' }
    const list = Promise.withResolvers<unknown>()
    const detail = Promise.withResolvers<unknown>()
    getChannels.mockReturnValueOnce(list.promise)
    getChannel.mockReturnValueOnce(detail.promise)
    vi.mocked(useChannelsStore).mockReturnValueOnce(store)
    const destination = ref(channel.id)
    const { canPostMessage, postMessage, postReadiness } = setup(destination)

    const loading = store.ensureChannels()
    socket.emit('CHANNEL_UPDATED', { id: channel.id })
    list.resolve({ data: { public: [channel, other], dm: [] } })
    await loading

    expect(store.channelsAvailable.value).toBe(true)

    const expectOnlyDestinationBlocked = async () => {
      expect(postReadiness.value).toBe('loading')
      await expect(postMessage()).resolves.toBe(false)
      expect(confirm).not.toHaveBeenCalled()
      destination.value = other.id
      expect(canPostMessage.value).toBe(true)
      destination.value = channel.id
      expect(canPostMessage.value).toBe(false)
    }

    await expectOnlyDestinationBlocked()

    const startFallback = async () => {
      const fallback = Promise.withResolvers<unknown>()
      getChannels.mockReturnValueOnce(fallback.promise)
      detail.reject(new Error('offline'))
      await flushPromises()
      expect(getChannels).toHaveBeenCalledTimes(2)
      await expectOnlyDestinationBlocked()

      return fallback
    }

    return {
      channel,
      other,
      detail,
      startFallback,
      canPostMessage,
      postMessage,
      confirm
    }
  }

  it.each(['detail', 'fallback'])(
    'waits for the destination update before checking forced notifications (%s)',
    async source => {
      const {
        channel,
        other,
        detail,
        startFallback,
        canPostMessage,
        postMessage,
        confirm
      } = await setupDestinationUpdate()
      const updated = { ...channel, force: true }

      if (source === 'detail') {
        detail.resolve({ data: updated })
      } else {
        const fallback = await startFallback()
        fallback.resolve({ data: { public: [updated, other], dm: [] } })
      }

      await flushPromises()
      expect(canPostMessage.value).toBe(true)
      expect(confirm).not.toHaveBeenCalled()
      await expect(postMessage()).resolves.toBe(false)
      expect(confirm).toHaveBeenCalledOnce()
      expect(send).not.toHaveBeenCalled()
      expect(clearState).not.toHaveBeenCalled()
    }
  )

  it('releases the destination if both the detail and fallback fail', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    const { startFallback, canPostMessage } = await setupDestinationUpdate()
    const fallback = await startFallback()
    const error = new Error('fallback failed')

    fallback.reject(error)
    await flushPromises()
    expect(log).toHaveBeenCalledWith(error)
    expect(getChannels).toHaveBeenCalledTimes(2)
    expect(canPostMessage.value).toBe(true)
    expect(send).not.toHaveBeenCalled()
    expect(clearState).not.toHaveBeenCalled()
  })

  it('allows attachments without stamps only when no text needs Markdown', async () => {
    stampsReady.value = false
    const { canPostMessage, postMessage } = setup()
    draft.attachments.push({ file: new File(['test'], 'test.txt') })
    expect(canPostMessage.value).toBe(false)
    await expect(postMessage()).resolves.toBe(false)
    expect(upload).not.toHaveBeenCalled()

    draft.text = ''
    expect(canPostMessage.value).toBe(true)
    upload.mockResolvedValueOnce({ data: { id: '123' } })
    await expect(postMessage()).resolves.toBe(true)
    expect(send).toHaveBeenCalledExactlyOnceWith('channel', {
      content: 'file/123'
    })
  })

  it('requires a selected destination and a non-empty draft', async () => {
    const channelId = ref(nilUuid)
    const { canPostMessage, postMessage } = setup(channelId)
    expect(canPostMessage.value).toBe(false)
    await expect(postMessage()).resolves.toBe(false)
    channelId.value = 'selected'
    expect(canPostMessage.value).toBe(true)
    draft.text = ''
    expect(canPostMessage.value).toBe(false)
    await expect(postMessage()).resolves.toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('usePostMessage', () => {
  describe('createContent', () => {
    beforeAll(() => {
      createTestingPinia()
    })

    it.each(TEST_CASES)('$description', async ({ input, files, expected }) => {
      const content = await createContent(input, files ?? [])
      expect(content).toBe(expected)
    })
  })
})

const FILES = ['fileUrl1', 'fileUrl2']
const FILE_LINKS = FILES.join('\n')
const LINK = `${EMBEDDING_ORIGIN}/files/${nilUuid}`
const LINE_BREAKS = '\n\n\n\n\n'
const SPACES = '     '

interface TestCase {
  description: string
  input: string
  files?: string[]
  expected: string
}

const TEST_CASES: TestCase[] = [
  {
    description: 'empty',
    input: '',
    expected: ''
  },
  {
    description: 'text',
    input: 'test text',
    expected: 'test text'
  },
  {
    description: 'link',
    input: LINK,
    expected: LINK
  },
  {
    description: 'text + link',
    input: `test text\n${LINK}`,
    expected: `test text\n${LINK}`
  },
  {
    description: 'line breaks',
    input: LINE_BREAKS,
    expected: LINE_BREAKS
  },
  {
    description: 'text + line breaks',
    input: `test text${LINE_BREAKS}`,
    expected: `test text${LINE_BREAKS}`
  },
  {
    description: 'link + line breaks',
    input: `${LINK}${LINE_BREAKS}`,
    expected: `${LINK}`
  },
  {
    description: 'text + link + line breaks',
    input: `test text\n${LINK}${LINE_BREAKS}`,
    expected: `test text\n${LINK}`
  },
  {
    description: 'empty + files',
    input: '',
    files: FILES,
    expected: FILE_LINKS
  },
  {
    description: 'text + files',
    input: 'test text',
    files: FILES,
    expected: `test text\n\n${FILE_LINKS}`
  },
  {
    description: 'link + files',
    input: LINK,
    files: FILES,
    expected: `${LINK}\n${FILE_LINKS}`
  },
  {
    description: 'lookalike origin + files',
    input: `${EMBEDDING_ORIGIN}.example.net/files/${nilUuid}`,
    files: FILES,
    expected: `${EMBEDDING_ORIGIN}.example.net/files/${nilUuid}\n${FILE_LINKS}`
  },
  {
    description: 'origin in credentials + files',
    input: `${EMBEDDING_ORIGIN}@example.net/files/${nilUuid}`,
    files: FILES,
    expected: `${EMBEDDING_ORIGIN}@example.net/files/${nilUuid}\n${FILE_LINKS}`
  },
  {
    description: 'text + link + files',
    input: `test text\n${LINK}`,
    files: FILES,
    expected: `test text\n${LINK}\n${FILE_LINKS}`
  },
  {
    description: 'line breaks + files',
    input: LINE_BREAKS,
    files: FILES,
    expected: `${LINE_BREAKS}\n${FILE_LINKS}`
  },
  {
    description: 'text + line breaks + files',
    input: `test text${LINE_BREAKS}`,
    files: FILES,
    expected: `test text${LINE_BREAKS}\n\n${FILE_LINKS}`
  },
  {
    description: 'link + line breaks + files',
    input: `${LINK}${LINE_BREAKS}`,
    files: FILES,
    expected: `${LINK}\n${FILE_LINKS}`
  },
  {
    description: 'text + link + line breaks + files',
    input: `test text\n${LINK}${LINE_BREAKS}`,
    files: FILES,
    expected: `test text\n${LINK}\n${FILE_LINKS}`
  },
  {
    description: 'bullet point link + files',
    input: `- ${LINK}`,
    files: FILES,
    expected: `- ${LINK}\n\n${FILE_LINKS}`
  },
  {
    description: 'bullet point link + line breaks + files',
    input: `- ${LINK}${LINE_BREAKS}`,
    files: FILES,
    expected: `- ${LINK}${LINE_BREAKS}\n\n${FILE_LINKS}`
  },
  {
    description: 'spaces + files',
    input: SPACES,
    files: FILES,
    expected: `${SPACES}\n${FILE_LINKS}`
  },
  {
    description: 'text ending with space',
    input: 'test text ',
    expected: 'test text '
  },
  {
    description: 'mixed whitespace',
    input: ' \t\n ',
    expected: ' \t\n '
  },
  {
    description: 'mixed whitespace + files',
    input: ' \t\n ',
    files: FILES,
    expected: ` \t\n \n${FILE_LINKS}`
  },
  {
    description: 'text ending with newline',
    input: 'test text\n',
    expected: 'test text\n'
  },
  {
    description: 'text ending with newline + files',
    input: 'test text\n',
    files: FILES,
    expected: `test text\n\n\n${FILE_LINKS}`
  },
  {
    description: 'link ending with newline + files',
    input: `${LINK}\n`,
    files: FILES,
    expected: `${LINK}\n${FILE_LINKS}`
  }
]
