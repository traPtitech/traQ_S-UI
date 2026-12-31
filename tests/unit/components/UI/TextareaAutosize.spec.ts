import { mount } from '@vue/test-utils'

import TextareaAutosize from '/@/components/UI/TextareaAutosize.vue'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('高さの再計測中に縮んだ祖先のスクロール位置を復元する', async () => {
  vi.stubGlobal('CSS', { supports: () => false })

  const outer = document.createElement('div')
  const inner = document.createElement('div')
  outer.append(inner)
  const wrapper = mount(TextareaAutosize, {
    attachTo: inner,
    props: { modelValue: 'first' }
  })
  const textarea = wrapper.get('textarea').element

  // jsdom ではレイアウトがないため、計測時のスクロール位置の切り詰めを再現する。
  Object.defineProperty(textarea, 'scrollHeight', {
    get() {
      outer.scrollTop = 10
      inner.scrollTop = 0
      return 240
    }
  })

  await wrapper.setProps({ modelValue: 'second' })

  outer.scrollTop = 60
  inner.scrollTop = 100
  await wrapper.setProps({ modelValue: 'third' })

  expect(textarea.style.height).toBe('240px')
  expect(outer.scrollTop).toBe(60)
  expect(inner.scrollTop).toBe(100)
  wrapper.unmount()
})

it.each(['', 'auto'])(
  '計測中だけ縦スクロールバーを隠し、元の overflow-y (%j) に戻す',
  async overflowY => {
    vi.stubGlobal('CSS', { supports: () => false })

    const wrapper = mount(TextareaAutosize, { props: { modelValue: '' } })
    const textarea = wrapper.get('textarea').element
    textarea.style.overflowY = overflowY

    Object.defineProperty(textarea, 'scrollHeight', {
      get: () => (textarea.style.overflowY === 'hidden' ? 40 : 60)
    })

    await wrapper.setProps({ modelValue: 'updated' })

    expect(textarea.style.height).toBe('40px')
    expect(textarea.style.overflowY).toBe(overflowY)
    wrapper.unmount()
  }
)

it('field-sizing 対応時は高さの調整をブラウザに任せる', async () => {
  vi.stubGlobal('CSS', { supports: () => true })

  const wrapper = mount(TextareaAutosize, { props: { modelValue: '' } })
  await wrapper.setProps({ modelValue: 'updated' })

  expect(wrapper.get('textarea').element.style.height).toBe('')
  wrapper.unmount()
})
