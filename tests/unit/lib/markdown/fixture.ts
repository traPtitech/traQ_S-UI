import { createHtmlRenderer } from '@traq-flavored-markdown/profile-traq/renderer'

import { withDefaultAdapters } from '/@/lib/markdown/runtime'
import { markdownParser } from '/@/lib/markdown/syntax'

const renderer = createHtmlRenderer(withDefaultAdapters())
export const getMarkdownRenderer = () => ({
  render: (source: string) => ({
    renderedText: renderer.render(markdownParser.parse(source).ast())
  })
})
export const renderInlineWithCurrentEntities = (source: string) => ({
  renderedText: renderer.render(markdownParser.parseInline(source).ast())
})
