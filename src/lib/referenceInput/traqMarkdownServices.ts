import { createHtmlRenderer } from '@traq-flavored-markdown/profile-traq/renderer'
import type { MarkdownServices } from '@traq-flavored-markdown/vue-editor'

import { analyzeMarkdownSource } from '../markdown/analysis'
import { presentation } from '../markdown/presentation'
import { withDefaultAdapters } from '../markdown/runtime'

const renderer = createHtmlRenderer(withDefaultAdapters(presentation))
export const defaultMarkdownServices: MarkdownServices = {
  analyze: analyzeMarkdownSource,
  render: (document, node) =>
    renderer.createSession(document).render({ roots: [node] })
}
