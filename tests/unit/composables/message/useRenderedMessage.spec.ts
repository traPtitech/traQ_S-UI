import { flushPromises, mount } from '@vue/test-utils'

import { useRenderedMessage } from '/@/composables/message/useRenderedMessage'

const { prepareMarkdown, renderIfReady } = vi.hoisted(() => ({
  prepareMarkdown: vi.fn(),
  renderIfReady: vi.fn()
}))

vi.mock('/@/lib/markdown/markdown', () => ({ prepareMarkdown, renderIfReady }))
vi.mock('/@/lib/markdown/previewUrls', () => ({ previewUrls: () => [] }))

const content = '<img src="x">\nA & B'
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({
    messagesMap: { value: new Map([['message', { content }]]) }
  })
}))

it.each(['初期化', '描画'])(
  'Markdown の%s失敗時は原文を表示して読み込みを終える',
  async phase => {
    const error = new Error(phase)
    const log = vi.spyOn(console, 'error').mockReturnValue(undefined)

    if (phase === '初期化') {
      prepareMarkdown.mockRejectedValueOnce(error)
    } else {
      renderIfReady.mockImplementationOnce(() => {
        throw error
      })
    }

    const wrapper = mount({
      setup: () => useRenderedMessage({ messageId: 'message' }),
      template: '<div :aria-busy="pending" v-html="content" />'
    })

    await flushPromises()

    expect(wrapper.attributes('aria-busy')).toBe('false')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('br').exists()).toBe(true)
    expect(wrapper.element.textContent).toBe('<img src="x">A & B')

    wrapper.unmount()
    log.mockRestore()
  }
)
