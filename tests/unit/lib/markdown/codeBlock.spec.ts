import type { Store } from '@traptitech/traq-markdown-it'

import { createMarkdownRenderer } from '/@/lib/markdown/traq-markdown-it'

const renderer = createMarkdownRenderer({} as Store, 'https://example.com')
const code = (lines: number) => 'const value = 1;\n'.repeat(lines)
const fence = (lines: number) => `~~~js:example.js\n${code(lines)}~~~`

const render = (source: string) => {
  const container = document.createElement('div')
  container.innerHTML = renderer.render(source).renderedText
  return container
}

describe('コードブロックのレンダリング', () => {
  it('5行まではコピーのみ、6行からは折りたたんで表示する', () => {
    const short = render(fence(5))
    expect(short.querySelector('.code-copy')).not.toBeNull()
    expect(short.querySelector('.code-toggle')).toBeNull()

    const long = render(fence(6))
    expect(long.querySelectorAll('pre')).toHaveLength(1)
    expect(long.querySelector('cite')?.textContent).toBe('example.js')
    expect(long.querySelector('code')?.textContent).toBe(code(6))
    expect(long.querySelector('code span')).not.toBeNull()
    expect(
      long.querySelector('[data-is-fold="true"] .code-toggle')
    ).not.toBeNull()
  })

  it('インデント形式と引用内のコードを個別に折りたたむ', () => {
    const quoted = fence(6)
      .split('\n')
      .map(line => '> ' + line)
      .join('\n')
    const content = render('    line\n'.repeat(6) + '\n' + quoted)
    expect(content.querySelectorAll('.code-toggle')).toHaveLength(2)
    expect(content.querySelector('blockquote .code-toggle')).not.toBeNull()
  })

  it('本文内の HTML はエスケープを維持する', () => {
    const source = '</code></pre><button class="code-copy">fake</button>'
    const content = render(`~~~text\n${source}\n~~~`)
    expect(content.querySelectorAll('button')).toHaveLength(1)
    expect(content.querySelector('code')?.textContent).toBe(source + '\n')
  })

  it('インラインコードや静的なプレビューに操作ボタンを含めない', () => {
    expect(render('`inline`').querySelector('button')).toBeNull()
    expect(renderer.renderInline(fence(6)).renderedText).not.toContain(
      '<button'
    )
    expect(renderer.renderPreview(fence(6)).renderedText).not.toContain(
      '<button'
    )
    expect(render(fence(6)).querySelector('.code-toggle')).not.toBeNull()
  })
})
