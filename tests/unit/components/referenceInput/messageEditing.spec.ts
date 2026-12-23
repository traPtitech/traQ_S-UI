import { mount } from '@vue/test-utils'

import MessageEditor from '/@/components/Main/MainView/MessageElement/MessageEditor.vue'
import ReferenceInput from '/@/components/UI/ReferenceInput.vue'

import { embedded, getEditor, installReferenceInputFixture } from './fixture'

await vi.hoisted(async () => {
  await import('./mocks')
})

installReferenceInputFixture()

vi.mock(
  '/@/components/Main/MainView/MessageElement/composables/useMessageEditing',
  () => ({
    useMessageEditing: () => ({
      editMessage: vi.fn(),
      cancel: vi.fn(),
      isBusy: false,
      isPostingAttachment: false,
      attachmentPostProgress: 0,
      addAttachment: vi.fn(),
      onAddAttachments: vi.fn()
    })
  })
)

vi.mock('/@/composables/messageComposer/useTextStampPickerInvoker', () => ({
  default: () => ({ toggleStampPicker: vi.fn() })
}))

it.each(['', 'first\nsecond\n', `hello ${embedded}`, ':test:'])(
  'starts editing at the end of %j',
  async rawContent => {
    const wrapper = mount(MessageEditor, {
      attachTo: document.body,
      props: { rawContent, messageId: 'message', channelId: 'channel' },
      global: {
        stubs: {
          MessageInputInsertStampButton: true,
          MessageInputUploadButton: true,
          MessageInputUploadProgress: true,
          MessageInputKeyGuide: true,
          FormButton: true,
          DropdownSuggester: true,
          AStamp: true
        }
      }
    })

    try {
      const input = wrapper.getComponent(ReferenceInput)
      await vi.waitFor(() => {
        const editor = getEditor(input)

        expect(document.activeElement).toBe(input.vm.element)
        expect(editor.snapshot.selection.head).toBe(
          editor.snapshot.document.text.length
        )
      })

      input.vm.insertText('!')
      await vi.waitFor(() =>
        expect(input.props('modelValue')).toBe(rawContent + '!')
      )
    } finally {
      wrapper.unmount()
    }
  }
)
