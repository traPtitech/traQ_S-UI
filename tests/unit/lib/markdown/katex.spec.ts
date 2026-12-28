import { ast, v1 } from '@traq-flavored-markdown/profile-traq'
import {
  createHtmlRenderer,
  createMessageView
} from '@traq-flavored-markdown/profile-traq/renderer'

import { withDefaultAdapters } from '/@/lib/markdown/runtime'

import { createTestRuntime } from './testRuntime'

const runtime = await createTestRuntime()
const parser = runtime.compile(v1).withOutput(ast)
const parse = (text: string) => parser.parse(text)
const renderer = createHtmlRenderer(withDefaultAdapters())
afterAll(() => runtime.dispose())

describe('Markdown math', () => {
  it.each([
    String.raw`$\frac{a}{b}$`,
    String.raw`$$
\frac{a}{b}
$$`
  ])('renders %s with the KaTeX stylesheet classes', text => {
    const container = document.createElement('div')
    container.innerHTML = renderer.render(parse(text))

    expect(container.querySelector('.katex .katex-base .mfrac')).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it.each([
    [String.raw`$\ce{H2O}$`, '.katex .msupsub'],
    [
      String.raw`$$
\ce{2 H2 + O2 -> 2 H2O}
$$`,
      '.katex svg'
    ],
    [String.raw`$\pu{123 kJ//mol}$`, '.katex .mfrac']
  ])('renders %s with mhchem', (text, selector) => {
    const container = document.createElement('div')
    container.innerHTML = renderer.render(parse(text))

    expect(container.querySelector(selector)).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it('renders chemistry in condensed previews', () => {
    const view = createMessageView({
      ...withDefaultAdapters(),
      origin: 'https://example.com'
    })
    const container = document.createElement('div')
    container.innerHTML = runtime
      .compile(v1)
      .withOutput(view.condensed)
      .parse(String.raw`$\ce{H2O}$`)

    expect(container.querySelector('.katex .msupsub')).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it('does not enable trusted HTML commands', () => {
    const container = document.createElement('div')
    container.innerHTML = renderer.render(
      parse(String.raw`$\href{https://example.com}{link}$`)
    )

    expect(container.querySelector('a')).toBeNull()
  })
})
