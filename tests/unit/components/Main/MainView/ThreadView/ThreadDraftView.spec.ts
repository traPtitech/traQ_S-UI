import type { FunctionalComponent, PropType } from 'vue'
import { defineComponent, effectScope, h, reactive, ref } from 'vue'
import type { LocationQuery } from 'vue-router'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import ThreadDraftView from '/@/components/Main/MainView/ThreadView/ThreadDraftView.vue'
import useDocumentTitle from '/@/composables/document/useDocumentTitle'
import { wsListener } from '/@/lib/websocket'
import type { ThreadCreatedEvent } from '/@/lib/websocket/events'
import { useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'

import { createThreadDetail } from '../../../../mocks/thread'

const threadId = '10000000-0000-4000-8000-000000000001'
const otherThreadId = '10000000-0000-4000-8000-000000000002'

const currentRoute = ref<{ path: string; query: LocationQuery; hash: string }>({
  path: '/channels/general',
  hash: '',
  query: { 'parent-message': 'parent-message', message: 'entry-message' }
})

const mocks = vi.hoisted(() => ({
  createThread: vi.fn(),
  fetchMessage: vi.fn(),
  getChannel: vi.fn(),
  postMessage: vi.fn(),
  replace: vi.fn(),
  moveThreadDraft: vi.fn(),
  state: { text: '', attachments: [] }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    currentRoute,
    replace: mocks.replace
  })
}))
vi.mock('/@/router', () => import('/@/router/routes'))

vi.mock('/@/lib/apis', () => ({
  default: {
    getMessage: mocks.fetchMessage,
    getMessages: vi.fn(),
    getFileMeta: vi.fn(),
    getOgp: vi.fn(),
    createThread: mocks.createThread,
    getChannel: mocks.getChannel,
    postMessage: mocks.postMessage
  },
  buildFilePathForPost: vi.fn(),
  formatResizeError: (_error: unknown, message: string) => message
}))
vi.mock('/@/lib/markdown/markdown', () => ({
  isEmbeddedLink: () => false
}))
vi.mock('/@/lib/markdown/internalLinkEmbedder', () => ({
  replace: (text: string) => text
}))

vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({
    channelIdToPath: () => ['general'],
    channelIdToPathString: () => 'general',
    channelIdToShortPathString: () => '#g'
  })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: false })
}))

vi.mock('/@/composables/messageInputState/useMessageInputState', () => ({
  default: () => ({ state: mocks.state })
}))
vi.mock('/@/composables/messageInputState/useMessageInputStateStatic', () => ({
  default: () => ({
    getMessageInputState: () => ({
      startPosting: () => () => undefined,
      state: mocks.state,
      isEmpty: !mocks.state.text,
      clearState: () => {
        mocks.state.text = ''
      }
    })
  })
}))
vi.mock('/@/store/ui/messageInputStateStore', () => ({
  threadDraftInputKey: (channelId: string, messageId: string) =>
    `thread-draft:${channelId}:${messageId}`,
  useMessageInputStateStore: () => ({
    threadDrafts,
    setThreadDraftName: (
      id: string,
      parentChannelId: string,
      customName: string
    ) => threadDrafts.value.set(id, { parentChannelId, customName }),
    moveThreadDraft: mocks.moveThreadDraft
  })
}))

const threadDrafts = ref(
  new Map<string, { parentChannelId: string; customName: string }>()
)

vi.mock('/@/lib/websocket', async () => {
  const { default: mitt } = await import('mitt')
  return { wsListener: mitt() }
})

vi.mock('/@/store/ui/mainView', () => {
  const primaryView = ref({ type: 'thread-draft', channelId: 'parent-channel' })
  return { useMainViewStore: () => ({ primaryView }) }
})
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => ({})
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: ref('me') })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap: { value: new Map() } })
}))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: () => ({}) }))
vi.mock('/@/store/entities/groups', () => ({ useGroupsStore: () => ({}) }))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast: vi.fn() })
}))

vi.mock('/@/components/Main/MainView/PrimaryViewFrame.vue', () => {
  const Frame: FunctionalComponent = (_, { slots }) =>
    h('div', [slots['header']?.(), slots['default']?.()])
  return { default: Frame }
})
vi.mock(
  '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeader.vue',
  () => {
    const Header: FunctionalComponent = (_, { slots }) =>
      h('header', slots['header']?.())
    return { default: Header }
  }
)
vi.mock(
  '/@/components/Main/MainView/ThreadView/ThreadHeader/ThreadHeaderTools.vue',
  () => ({ default: () => h('div') })
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelViewContent/ChannelViewContent.vue',
  () => {
    const Content: FunctionalComponent = (_, { slots }) =>
      h('div', slots['default']?.())
    return { default: Content }
  }
)
vi.mock(
  '/@/components/Main/MainView/MessagesScroller/MessagesScroller.vue',
  () => ({ default: () => h('div') })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInput.vue',
  async () => {
    const { default: usePostMessage } =
      await import('/@/components/Main/MainView/MessageInput/composables/usePostMessage')
    return {
      default: defineComponent({
        props: {
          channelId: { type: String, required: true },
          resolvePostChannelId: {
            type: Function as PropType<(text: string) => Promise<string>>,
            required: true
          }
        },
        emits: ['posted'],
        setup(props, { emit, expose }) {
          const key = ref(props.channelId)
          const { postMessage, isPosting } = usePostMessage(
            key,
            key,
            props.resolvePostChannelId
          )
          expose({ isPosting })
          return () =>
            h(
              'button',
              {
                'aria-label': '投稿',
                onClick: async () => {
                  if (await postMessage()) emit('posted')
                }
              },
              '投稿'
            )
        }
      })
    }
  }
)

enableAutoUnmount(afterEach)

describe('ThreadDraftView', () => {
  let scope: ReturnType<typeof effectScope>
  let previousDocumentTitle: string

  beforeEach(() => {
    vi.resetAllMocks()
    threadDrafts.value.clear()
    currentRoute.value = {
      path: '/channels/general',
      hash: '',
      query: { 'parent-message': 'parent-message', message: 'entry-message' }
    }
    scope = effectScope()
    previousDocumentTitle = document.title
    mocks.state = reactive({ text: '', attachments: [] })
    mocks.createThread.mockResolvedValue({
      data: {
        id: threadId,
        name: '手動の名前',
        parentChannelId: 'parent-channel',
        parentMessageId: 'parent-message'
      }
    })
    mocks.postMessage.mockResolvedValue({})
  })

  afterEach(() => {
    scope.stop()
    document.title = previousDocumentTitle
    vi.restoreAllMocks()
  })

  const mountDraft = () => {
    const pinia = createPinia()
    wsListener.all.clear()
    // convertToRefsStore のキャッシュをテストごとの Pinia に切り替える。
    useThreadsStore(pinia)

    const messages = useMessagesStore(pinia)
    messages.extendMessagesMap([
      {
        id: 'parent-message',
        channelId: 'parent-channel',
        threadId: null,
        userId: 'author',
        content: 'parent',
        createdAt: '',
        updatedAt: '',
        pinned: false,
        stamps: []
      }
    ])

    return mount(ThreadDraftView, {
      global: {
        plugins: [boolAttr, pinia],
        stubs: { RouterLink: { template: '<a><slot /></a>' } }
      },
      props: {
        isReady: true,
        parentChannelId: 'parent-channel',
        parentMessageId: 'parent-message'
      }
    })
  }

  const nameButton = '[aria-label="スレッド名を編集"]'
  const emitThreadCreated = (id: string) => {
    const emitter = wsListener as typeof wsListener & {
      emit(type: 'THREAD_CREATED', body: ThreadCreatedEvent): void
    }

    emitter.emit('THREAD_CREATED', {
      id,
      parentChannelId: 'parent-channel',
      parentMessageId: id === otherThreadId ? 'other-message' : 'parent-message'
    })
  }

  const send = async (wrapper: ReturnType<typeof mountDraft>) => {
    await wrapper.get('button[aria-label="投稿"]').trigger('click')
    await flushPromises()
  }

  it('creates the thread on first submission using the manually edited name', async () => {
    const wrapper = mountDraft()
    scope.run(useDocumentTitle)

    expect(document.title).toContain('#g/新しいスレッド')
    expect(wrapper.get('header').text()).toBe(
      `general/${wrapper.get(nameButton).text()}`
    )
    expect(wrapper.get(nameButton).text()).toMatch(
      /^新しいスレッド \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    )

    const defaultName = wrapper.get(nameButton).text()
    await wrapper.get(nameButton).trigger('click')
    const emptyNameInput = wrapper.get('input')
    expect(emptyNameInput.element.value).toBe('')

    await emptyNameInput.trigger('blur')
    expect(wrapper.get(nameButton).text()).toBe(defaultName)

    mocks.state.text = '最初の行\n二行目'
    await wrapper.vm.$nextTick()

    expect(wrapper.get(nameButton).text()).toBe('最初の行')
    expect(document.title).toContain('#g/最初の行')

    await wrapper.get(nameButton).trigger('click')
    const input = wrapper.get('input')
    expect(input.element.value).toBe('')
    expect(wrapper.get('header').text()).toBe('general/最初の行')

    await input.trigger('compositionstart')
    await input.setValue('手動の名前')
    expect(wrapper.get('bdi[aria-hidden="true"]').text()).toBe('手動の名前')
    expect(document.title).toContain('#g/手動の名前')

    await input.trigger('compositionend')
    await input.trigger('keydown.enter')
    mocks.state.text = '編集後の一行目\n二行目'
    await wrapper.vm.$nextTick()

    expect(wrapper.get(nameButton).text()).toBe('手動の名前')
    expect(document.title).toContain('#g/手動の名前')
    expect(mocks.createThread).not.toHaveBeenCalled()
    expect(mocks.postMessage).not.toHaveBeenCalled()

    currentRoute.value = {
      path: '/channels/general',
      hash: '',
      query: { 'parent-message': 'parent-message', message: '' }
    }
    await send(wrapper)

    expect(mocks.createThread).toHaveBeenCalledWith({
      name: '手動の名前',
      parentMessageId: 'parent-message'
    })
    expect(
      useMessagesStore().messagesMap.value.get('parent-message')?.threadId
    ).toBe(threadId)
    expect(mocks.postMessage).toHaveBeenCalledWith(threadId, {
      content: '編集後の一行目\n二行目'
    })
    expect(mocks.createThread).toHaveBeenCalledBefore(mocks.postMessage)
    expect(mocks.replace).toHaveBeenCalledWith({
      path: `/channels/general/${threadId}`,
      query: {},
      hash: ''
    })
  })

  it('uses the displayed timestamped name when the first line is empty', async () => {
    const wrapper = mountDraft()
    const defaultName = wrapper.get(nameButton).text()
    mocks.state.text = '\n二行目'

    await send(wrapper)

    expect(mocks.createThread).toHaveBeenCalledWith({
      name: defaultName,
      parentMessageId: 'parent-message'
    })
  })

  it('opens the thread created by another client and carries over the draft', async () => {
    const wrapper = mountDraft()
    mocks.state.text = '入力中の本文'
    emitThreadCreated(otherThreadId)
    await flushPromises()
    expect(useThreadsStore().threadsMap.value.has(otherThreadId)).toBe(false)
    expect(mocks.replace).not.toHaveBeenCalled()

    currentRoute.value = {
      ...currentRoute.value,
      query: { ...currentRoute.value.query, file: 'file-id' },
      hash: '#section'
    }

    emitThreadCreated(threadId)
    await flushPromises()
    expect(mocks.getChannel).not.toHaveBeenCalled()
    expect(mocks.moveThreadDraft).toHaveBeenCalledWith(
      'parent-message',
      threadId
    )
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
      path: `/channels/general/${threadId}`,
      query: { file: 'file-id' },
      hash: '#section'
    })
    expect(mocks.createThread).not.toHaveBeenCalled()
    expect(mocks.postMessage).not.toHaveBeenCalled()

    wrapper.unmount()
    mocks.getChannel.mockClear()
    emitThreadCreated('10000000-0000-4000-8000-000000000003')
    await flushPromises()
    expect(mocks.getChannel).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'posts to the winning thread on conflict (event first: %s)',
    async eventFirst => {
      const wrapper = mountDraft()
      const request = Promise.withResolvers<{
        data: { id: string; name: string }
      }>()
      mocks.createThread.mockReturnValueOnce(request.promise)
      mocks.fetchMessage.mockResolvedValue({
        data: { id: 'parent-message', channelId: 'parent-channel', threadId }
      })
      mocks.getChannel.mockResolvedValue({
        data: createThreadDetail({
          id: threadId,
          name: '先に作成されたスレッド',
          parentId: 'parent-channel',
          parentMessageId: 'parent-message'
        })
      })
      mocks.state.text = '投稿する本文'

      await send(wrapper)
      expect(mocks.createThread).toHaveBeenCalledTimes(1)

      if (eventFirst) emitThreadCreated(threadId)
      await flushPromises()
      expect(mocks.replace).not.toHaveBeenCalled()

      request.reject({
        isAxiosError: true,
        response: { status: 409 }
      })
      await flushPromises()

      expect(mocks.fetchMessage).toHaveBeenCalledTimes(eventFirst ? 0 : 1)
      expect(mocks.postMessage).toHaveBeenCalledExactlyOnceWith(threadId, {
        content: '投稿する本文'
      })
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
        path: `/channels/general/${threadId}`,
        query: {},
        hash: ''
      })
    }
  )

  it('reuses the created thread when retrying a failed post', async () => {
    const wrapper = mountDraft()
    mocks.state.text = 'あ'.repeat(192)
    mocks.postMessage.mockRejectedValueOnce(new Error('送信失敗'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await send(wrapper)

    expect(mocks.replace).not.toHaveBeenCalled()
    expect(mocks.state.text).toHaveLength(192)

    await send(wrapper)

    expect(mocks.createThread).toHaveBeenCalledExactlyOnceWith({
      name: 'あ'.repeat(191),
      parentMessageId: 'parent-message'
    })
    expect(mocks.postMessage).toHaveBeenCalledTimes(2)
    expect(mocks.replace).toHaveBeenCalledWith({
      path: `/channels/general/${threadId}`,
      query: {},
      hash: ''
    })
  })
})
