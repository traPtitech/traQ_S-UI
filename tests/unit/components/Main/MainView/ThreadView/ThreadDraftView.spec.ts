import type { FunctionalComponent, PropType } from 'vue'
import { defineComponent, effectScope, h, reactive, ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ThreadDraftView from '/@/components/Main/MainView/ThreadView/ThreadDraftView.vue'
import useDocumentTitle from '/@/composables/document/useDocumentTitle'

const mocks = vi.hoisted(() => ({
  createThread: vi.fn(),
  postMessage: vi.fn(),
  replace: vi.fn(),
  state: { text: '', attachments: [] }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    currentRoute: { value: {} },
    replace: mocks.replace
  })
}))
vi.mock('/@/router', () => ({
  constructChannelPath: (path: string) => '/channels/' + path
}))

vi.mock('/@/lib/apis', () => ({
  default: { createThread: mocks.createThread, postMessage: mocks.postMessage },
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
      state: mocks.state,
      isEmpty: !mocks.state.text,
      clearState: () => {
        mocks.state.text = ''
      }
    })
  })
}))
vi.mock('/@/store/ui/messageInputStateStore', () => ({
  createDefaultValue: vi.fn(),
  useMessageInputStateStore: () => ({ setStore: vi.fn() })
}))

vi.mock('/@/store/ui/mainView', () => {
  const primaryView = ref({ type: 'thread-draft', channelId: 'parent-channel' })
  return { useMainViewStore: () => ({ primaryView }) }
})
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => ({})
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ messagesMap: { value: new Map() } })
}))
vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({})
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
        setup(props, { emit }) {
          const key = ref(props.channelId)
          const { postMessage } = usePostMessage(
            key,
            key,
            props.resolvePostChannelId
          )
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
    scope = effectScope()
    previousDocumentTitle = document.title
    mocks.state = reactive({ text: '', attachments: [] })
    mocks.createThread.mockResolvedValue({
      data: { id: 'thread-id', name: '手動の名前' }
    })
    mocks.postMessage.mockResolvedValue({})
  })

  afterEach(() => {
    scope.stop()
    document.title = previousDocumentTitle
    vi.restoreAllMocks()
  })

  const mountDraft = () =>
    mount(ThreadDraftView, {
      global: {
        plugins: [boolAttr],
        stubs: { RouterLink: { template: '<a><slot /></a>' } }
      },
      props: {
        isReady: true,
        parentChannelId: 'parent-channel',
        parentMessageId: 'parent-message'
      }
    })

  const nameButton = '[aria-label="スレッド名を編集"]'

  const send = async (wrapper: ReturnType<typeof mountDraft>) => {
    await wrapper.get('button[aria-label="投稿"]').trigger('click')
    await flushPromises()
  }

  it('creates the thread on first submission using the manually edited name', async () => {
    const wrapper = mountDraft()
    scope.run(useDocumentTitle)

    expect(document.title).toContain('#g/新しいスレッド')
    expect(wrapper.get('header').text()).toMatch(/#\s*general\/新しいスレッド/)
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
    expect(wrapper.get('header').text()).toMatch(/#\s*general\//)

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

    await send(wrapper)

    expect(mocks.createThread).toHaveBeenCalledWith({
      name: '手動の名前',
      parentMessageId: 'parent-message'
    })
    expect(mocks.postMessage).toHaveBeenCalledWith('thread-id', {
      content: '編集後の一行目\n二行目'
    })
    expect(mocks.createThread).toHaveBeenCalledBefore(mocks.postMessage)
    expect(mocks.replace).toHaveBeenCalledWith('/channels/general/thread-id')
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
    expect(mocks.replace).toHaveBeenCalledWith('/channels/general/thread-id')
  })
})
