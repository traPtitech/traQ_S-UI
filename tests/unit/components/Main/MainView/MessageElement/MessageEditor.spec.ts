import { nextTick, reactive } from 'vue'

import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import MessageEditor from '/@/components/Main/MainView/MessageElement/MessageEditor.vue'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'

const { editMessage } = vi.hoisted(() => ({ editMessage: vi.fn() }))
const route = reactive({ path: '/channels/a' })

vi.mock('vue-router', () => ({ useRoute: () => route }))
vi.mock('/@/lib/apis', () => ({ default: { editMessage } }))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({
    messagesMap: {
      value: new Map([
        ['a', { content: '元の本文' }],
        ['b', { content: '別の投稿' }]
      ])
    },
    createMessageOwner: () => ({ add: vi.fn(), dispose: vi.fn() })
  })
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast: vi.fn() })
}))
vi.mock(
  '/@/components/Main/MainView/composables/useTextStampPickerInvoker',
  () => ({
    default: () => ({})
  })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputTextArea.vue',
  () => ({
    default: {
      name: 'MessageInputTextArea',
      props: ['modelValue'],
      emits: ['update:modelValue', 'postMessage']
    }
  })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputInsertStampButton.vue',
  () => ({ default: {} })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputUploadButton.vue',
  () => ({ default: {} })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputKeyGuide.vue',
  () => ({ default: {} })
)
vi.mock(
  '/@/components/Main/MainView/MessageInput/MessageInputUploadProgress.vue',
  () => ({ default: {} })
)

const startEditing = () => {
  const pinia = createPinia()
  const store = useMessageEditingStateStore(pinia)
  store.startEditing('a')

  const mountEditor = () => {
    const draft = store.draft.value
    if (!draft) throw new Error('Missing draft')

    return shallowMount(MessageEditor, {
      props: { draft, channelId: 'channel' },
      global: { plugins: [pinia] }
    })
  }

  return { store, mountEditor }
}

it('最新ページへの移動でエディターが破棄されても下書きを復元し、保存後に破棄する', async () => {
  const { store, mountEditor } = startEditing()
  const first = mountEditor()
  first
    .getComponent({ name: 'MessageInputTextArea' })
    .vm.$emit('update:modelValue', '編集中')
  first.unmount()

  const second = mountEditor()
  onTestFinished(() => second.unmount())
  const input = second.getComponent({ name: 'MessageInputTextArea' })
  expect(input.props('modelValue')).toBe('編集中')

  input.vm.$emit('postMessage')
  await flushPromises()
  expect(editMessage).toHaveBeenCalledWith('a', { content: '編集中' })
  expect(store.draft.value).toBeUndefined()
})

it('保存待ちの間にエディターを開き直して追記した本文を保持する', async () => {
  const saving = Promise.withResolvers<void>()
  editMessage.mockReturnValueOnce(saving.promise)

  const { store, mountEditor } = startEditing()
  const first = mountEditor()
  const input = first.getComponent({ name: 'MessageInputTextArea' })
  input.vm.$emit('update:modelValue', '保存する本文')
  input.vm.$emit('postMessage')
  expect(editMessage).toHaveBeenLastCalledWith('a', { content: '保存する本文' })
  first.unmount()

  const second = mountEditor()
  onTestFinished(() => second.unmount())
  const reopened = second.getComponent({ name: 'MessageInputTextArea' })
  reopened.vm.$emit('update:modelValue', '保存する本文に追記')

  saving.resolve()
  await flushPromises()
  expect(store.draft.value?.text).toBe('保存する本文に追記')

  reopened.vm.$emit('postMessage')
  await flushPromises()
  expect(editMessage).toHaveBeenLastCalledWith('a', {
    content: '保存する本文に追記'
  })
  expect(store.draft.value).toBeUndefined()
})

it('編集の切り替え、キャンセル、画面遷移で下書きを区切る', async () => {
  const store = useMessageEditingStateStore(createPinia())
  store.startEditing('a')
  const first = store.draft.value
  if (!first) throw new Error('Missing draft')

  first.text = '編集中'
  store.startEditing('b')
  store.finishEditing(first)
  expect(store.draft.value).toEqual({ messageId: 'b', text: '別の投稿' })

  const second = store.draft.value
  if (!second) throw new Error('Missing draft')

  store.finishEditing(second)
  expect(store.editingMessageId.value).toBeUndefined()

  store.startEditing('a')
  expect(store.draft.value?.text).toBe('元の本文')
  route.path = '/channels/b'
  await nextTick()
  expect(store.draft.value).toBeUndefined()
})
