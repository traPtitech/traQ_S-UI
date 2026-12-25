import { dom } from '@traq-flavored-markdown/traq/adapters'
import { createMarkdownServices } from '@traq-flavored-markdown/traq/editor'
import { createHtmlRenderer } from '@traq-flavored-markdown/traq/renderer'

import { presentation } from '../markdown/presentation'
import { withDefaultAdapters } from '../markdown/runtime'
import { markdownParser } from '../markdown/syntax'

export const defaultMarkdownServices = createMarkdownServices({
  parser: markdownParser,
  renderer: createHtmlRenderer({
    ...withDefaultAdapters(presentation),
    serialize: dom()
  })
})
