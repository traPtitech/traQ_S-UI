import { createHighlighter } from '@traq-flavored-markdown/plugin-commonmark/highlight'
import { createMathRenderer } from '@traq-flavored-markdown/plugin-extensions/math'
import { createPresentationAdapters } from '@traq-flavored-markdown/profile-traq/adapters'
import 'katex/contrib/mhchem'

export { v1 } from '@traq-flavored-markdown/profile-traq'
export { endsWithResourceLink } from '@traq-flavored-markdown/profile-traq/messages'
export { createMessageRenderer } from '@traq-flavored-markdown/profile-traq/renderer'
export { loadRuntime as loadMarkdownRuntime } from '@traq-flavored-markdown/runtime-traq/browser'
export {
  embedReferences,
  mentionsUser,
  planReferenceEmbedding,
  unembedReferences
} from '@traq-flavored-markdown/runtime-traq/processing'

export const withDefaultAdapters = createPresentationAdapters({
  createHighlighter,
  createMathRenderer
})
