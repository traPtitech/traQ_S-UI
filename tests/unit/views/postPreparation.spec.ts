import { h, reactive, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { onTestFinished } from 'vitest'

import { $boolAttr } from '/@/bool-attr'
import MessageInput from '/@/components/Main/MainView/MessageInput/MessageInput.vue'
import ShareTargetForm from '/@/components/ShareTarget/ShareTargetForm.vue'
import { usePostMessageTasks } from '/@/views/composables/usePostMessageTasks'
import { useStartupTasks } from '/@/views/composables/useStartupTasks'

const available = ref(false)
const updatingChannel = ref<string>()
const post = vi.fn()
const load = vi.fn()
const retry = vi.fn()
const done = () => Promise.resolve()
vi.mock('/@/composables/storage/useIndexedDbValue', () => ({
  key: 'key',
  default: (
    _name: string,
    _version: number,
    _migrations: unknown,
    initial: object
  ) => [reactive(initial)]
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersAvailable: ref(true), ensureUsers: done })
}))
vi.mock('/@/store/entities/groups', () => ({
  useGroupsStore: () => ({
    userGroupsAvailable: available,
    ensureUserGroups: load,
    refreshUserGroups: retry
  })
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: () => ({ stampsAvailable: ref(true), ensureStamps: done })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    channelsAvailable: ref(true),
    channelsMap: ref(new Map()),
    isChannelUpdating: (id: string) => updatingChannel.value === id,
    ensureChannels: done
  })
}))
vi.mock('/@/store/entities/stampPalettes', () => ({
  useStampPalettesStore: () => ({})
}))
vi.mock('/@/store/domain/stampRecommendations', () => ({
  useStampRecommendations: () => ({})
}))
vi.mock('/@/store/domain/stampHistory', () => ({ useStampHistory: () => ({}) }))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ detail: ref({ homeChannel: 'home' }) })
}))
vi.mock('/@/store/domain/viewStateSenderStore', () => ({
  useViewStateSenderStore: () => ({ isTyping: ref(false) })
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast: vi.fn() })
}))
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({
    sendWithModifierKey: ref('modifier'),
    modifierKey: ref({ ctrl: true })
  })
}))
vi.mock('/@/lib/apis', () => ({
  default: { postMessage: (...args: unknown[]) => post(...args) }
}))
vi.mock('/@/lib/markdown/markdown', () => ({ isEmbeddedLink: () => false }))
vi.mock('/@/lib/markdown/internalLinkEmbedder', () => ({
  replace: (text: string) => text
}))
vi.mock('/@/lib/dom/browser', () => ({
  isMac: () => false,
  isTouchDevice: () => false,
  isFirefox: () => false,
  checkLevel2InputEventsSupport: () => true
}))
vi.mock('/@/lib/resize', () => ({}))
vi.mock('/@/composables/useChannelPath', () => ({ default: () => ({}) }))
vi.mock('/@/composables/useChannelOptions', () => ({
  default: () => ({ channelOptions: [] })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: ref(false) })
}))
vi.mock(
  '/@/components/Main/MainView/composables/useTextStampPickerInvoker',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/composables/useAttachments',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/composables/suggestion/useSuggester',
  () => ({
    default: () => ({ onKeyDown: vi.fn(), position: ref({ top: 0, left: 0 }) })
  })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/composables/usePaste',
  () => ({ default: () => ({}) })
)

vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputLeftControls.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputPreview.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputTypingUsers.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputInsertStampButton.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputUploadButton.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputFileList.vue',
  () => ({ default: { render: () => null } })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/DropdownSuggester/DropdownSuggester.vue',
  () => ({ default: { render: () => null } })
)
vi.mock('/@/components/UI/AIcon.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/components/UI/FormSelectorFilterable.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: vi.fn(), off: vi.fn() }
}))

const setup = (share: boolean) => {
  post.mockClear()
  available.value = false
  updatingChannel.value = undefined
  const wrapper = mount(
    {
      setup() {
        const tasks = useStartupTasks()
        const { posting } = usePostMessageTasks(tasks)
        tasks.start(posting)

        return () =>
          share
            ? h(ShareTargetForm, { defaultText: 'original' })
            : h(MessageInput, {
                channelId: 'home',
                typingUsers: [],
                showToNewMessageButton: false
              })
      }
    },
    { global: { plugins: [createPinia()], mocks: { $boolAttr } } }
  )
  onTestFinished(() => wrapper.unmount())

  return wrapper
}

it('keeps the input editable but blocks both keyboard and button submission until ready', async () => {
  const request = Promise.withResolvers<void>()
  load.mockReturnValueOnce(request.promise)
  const wrapper = setup(false)
  const input = wrapper.get('textarea')
  const button = wrapper.get('[data-testid="message-send-button"]')
  await input.setValue('hello')
  expect(button.attributes('disabled')).toBeDefined()
  await input.trigger('keydown', { key: 'Enter', ctrlKey: true })
  await flushPromises()
  expect(post).not.toHaveBeenCalled()
  expect(input.element.value).toBe('hello')
  await input.setValue('edited')
  available.value = true
  request.resolve()
  await flushPromises()
  expect(button.attributes('disabled')).toBeUndefined()
  expect(post).not.toHaveBeenCalled()
  await input.trigger('keydown', { key: 'Enter', ctrlKey: true })
  await flushPromises()
  expect(post).toHaveBeenCalledExactlyOnceWith('home', { content: 'edited' })
})

it.each([false, true])(
  'keeps the draft while the destination is updating (share: %s)',
  async share => {
    load.mockResolvedValueOnce(undefined)
    const wrapper = setup(share)
    available.value = true
    const input = wrapper.get('textarea')
    const button = wrapper.get(
      share
        ? 'button[data-type="primary"]'
        : '[data-testid="message-send-button"]'
    )
    await input.setValue('draft')
    expect(button.attributes('disabled')).toBeUndefined()

    updatingChannel.value = 'home'
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    if (!share) await input.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(post).not.toHaveBeenCalled()

    updatingChannel.value = undefined
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
    expect(input.element.value).toBe('draft')
    expect(post).not.toHaveBeenCalled()

    await button.trigger('click')
    await flushPromises()
    expect(post).toHaveBeenCalledExactlyOnceWith('home', { content: 'draft' })
  }
)

it('offers recovery inside the share form and sends only after another click', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  load.mockRejectedValueOnce({ isAxiosError: true, response: { status: 429 } })
  retry.mockImplementationOnce(async () => {
    available.value = true
  })
  const wrapper = setup(true)
  await flushPromises()
  const input = wrapper.get('textarea')
  const button = wrapper.get('button[data-type="primary"]')
  expect(button.attributes('disabled')).toBeDefined()
  expect(input.element.value).toBe('original')
  await input.setValue('revised')
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(retry).toHaveBeenCalledOnce()
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(button.attributes('disabled')).toBeUndefined()
  expect(post).not.toHaveBeenCalled()
  await button.trigger('click')
  await flushPromises()
  expect(post).toHaveBeenCalledExactlyOnceWith('home', { content: 'revised' })
})
