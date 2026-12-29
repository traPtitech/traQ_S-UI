import { type Store, traQMarkdownIt } from '@traptitech/traq-markdown-it'

import 'katex/contrib/mhchem'

import { renderCodeBlock } from './renderCodeBlock'

// これをすることでtree-shakeできる
export { traQMarkdownIt }

const enableCodeBlocks = ({ md }: traQMarkdownIt) => {
  const { rules } = md.renderer

  for (const type of ['fence', 'code_block'] as const) {
    const original = rules[type]
    if (!original) continue

    rules[type] = (tokens, index, options, env, self) => {
      const html = original(tokens, index, options, env, self)
      return renderCodeBlock(tokens[index]?.content ?? '', html)
    }
  }
}

const autoDirectionTokenTypes = new Set([
  'paragraph_open',
  'heading_open',
  'list_item_open',
  'th_open',
  'td_open'
])

const createMarkdown = (store: Store, origin: string) => {
  const instance = new traQMarkdownIt(store, [], origin)
  instance.md.core.ruler.after('inline', 'bidi-auto-direction', state => {
    for (const token of state.tokens) {
      if (autoDirectionTokenTypes.has(token.type)) {
        token.attrSet('dir', 'auto')
      }
    }
  })

  return instance
}

export const createMarkdownRenderer = (store: Store, origin: string) => {
  const md = createMarkdown(store, origin)
  enableCodeBlocks(md)

  // プロフィールなどの静的なプレビューには操作用の HTML を含めない。
  let preview: traQMarkdownIt | undefined

  return {
    render: (text: string) => md.render(text),
    renderPreview(text: string) {
      preview ??= createMarkdown(store, origin)
      return preview.render(text)
    },
    renderInline: (text: string) => md.renderInline(text),
    parse: (text: string) => md.md.parse(text, {}),
    isEmbeddedLink: (text: string) =>
      md.embeddingExtractor.urlToEmbeddingData(text) !== undefined
  }
}
