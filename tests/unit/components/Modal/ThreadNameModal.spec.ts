import { ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ThreadNameModal from '/@/components/Modal/ThreadNameModal.vue'
import type { ModalState } from '/@/store/ui/modal/states'

vi.mock('/@/composables/channels/useThreadEdit', () => ({
  default: () => ({
    thread: ref({ name: '元の名前' }),
    isParentArchived: ref(false),
    canEdit: ref(true),
    isSaving: ref(false),
    confirmation: ref(undefined),
    retryConfirmation: vi.fn(),
    save
  }),
  getThreadNameError: () => '名前の保存に失敗しました'
}))
vi.mock('/@/store/ui/modal', () => ({
  useModalStore: () => ({ currentState, shouldShowModal, popOrCloseModal })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ primaryView })
}))

const threadId = 'thread'
const save = vi.fn<(patch: { name: string }) => Promise<'saved'>>()
const popOrCloseModal = vi.fn<() => Promise<void>>()
const currentState = ref<ModalState>()
const shouldShowModal = ref(true)
const primaryView = ref({ type: 'thread', channelId: threadId })

const mountModal = () =>
  mount(ThreadNameModal, {
    props: { channelId: threadId, entryId: 'first' },
    attachTo: document.body,
    global: {
      plugins: [boolAttr],
      stubs: { ModalFrame: { template: '<section><slot /></section>' } }
    }
  })

beforeEach(() => {
  currentState.value = {
    type: 'thread-name',
    channelId: threadId,
    entryId: 'first'
  }
  shouldShowModal.value = true
  save.mockReset().mockResolvedValue('saved')
  popOrCloseModal.mockReset().mockResolvedValue(undefined)
})
enableAutoUnmount(afterEach)

it.each(['notification', 'thread-name'] as const)(
  'does not close a replacement %s modal after an earlier save finishes',
  async type => {
    const pending = Promise.withResolvers<'saved'>()
    save.mockReturnValueOnce(pending.promise)
    const previous = mountModal()
    await previous.get('textarea').setValue('新しい名前')
    await previous.get('[aria-label="保存"]').trigger('click')
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: '新しい名前' })

    currentState.value =
      type === 'notification'
        ? { type, channelId: threadId }
        : { type, channelId: threadId, entryId: 'second' }
    pending.resolve('saved')
    await flushPromises()
    expect(popOrCloseModal).not.toHaveBeenCalled()
  }
)

it('closes the current entry without saving an unchanged name', async () => {
  const wrapper = mountModal()
  expect(wrapper.get('button[data-type="tertiary"]').text()).toBe('キャンセル')
  expect(wrapper.get('[aria-label="保存"]').attributes('data-type')).toBe(
    'primary'
  )
  await wrapper.get('[aria-label="保存"]').trigger('click')
  expect(save).not.toHaveBeenCalled()
  expect(popOrCloseModal).toHaveBeenCalledOnce()
})

it('closes a reconstructed history entry with the same ID', async () => {
  const wrapper = mountModal()
  currentState.value = {
    type: 'thread-name',
    channelId: threadId,
    entryId: 'first'
  }
  await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
  expect(popOrCloseModal).toHaveBeenCalledOnce()
})

it('closes only once and restores focus to the opening control', async () => {
  const opener = document.createElement('button')
  document.body.appendChild(opener)
  try {
    opener.focus()
    const wrapper = mountModal()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    await wrapper.get('textarea').setValue('新しい名前')
    await wrapper.get('[aria-label="保存"]').trigger('click')
    await flushPromises()
    expect(popOrCloseModal).toHaveBeenCalledOnce()

    currentState.value = undefined
    wrapper.unmount()
    await flushPromises()
    expect(document.activeElement).toBe(opener)
  } finally {
    opener.remove()
  }
})
