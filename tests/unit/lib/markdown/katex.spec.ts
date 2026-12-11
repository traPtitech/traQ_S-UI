import { readFile } from 'node:fs/promises'

import { createRuntime, presets } from '@traq-flavored-markdown/sdk'
import { createHtmlRenderer } from '@traq-flavored-markdown/sdk/renderer'

import { createMessageRenderer, withDefaultAdapters } from '/@/lib/markdown/runtime'

const runtime = await createRuntime(
  await readFile('node_modules/@traq-flavored-markdown/sdk/dist/parser.wasm')
)
const parser = runtime.createParser(presets.traq.v1)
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
    container.innerHTML = renderer.render(parser.parse(text))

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
    container.innerHTML = renderer.render(parser.parse(text))

    expect(container.querySelector(selector)).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it('renders chemistry in condensed previews', () => {
    const { condensed } = createMessageRenderer({
      ...withDefaultAdapters(),
      origin: 'https://example.com'
    })
    const container = document.createElement('div')
    container.innerHTML = condensed.render(
      parser.parse(String.raw`$\ce{H2O}$`)
    ).html

    expect(container.querySelector('.katex .msupsub')).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it('does not enable trusted HTML commands', () => {
    const container = document.createElement('div')
    container.innerHTML = renderer.render(
      parser.parse(String.raw`$\href{https://example.com}{link}$`)
    )

    expect(container.querySelector('a')).toBeNull()
  })
})
