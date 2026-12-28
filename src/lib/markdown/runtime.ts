import { createHighlighter } from '@traq-flavored-markdown/plugin-commonmark/highlight'
import { createMathRenderer } from '@traq-flavored-markdown/plugin-extensions/math'
import { createPresentationAdapters } from '@traq-flavored-markdown/profile-traq/adapters'
import {
  ast,
  combine,
  mentionsUser,
  references,
  v1
} from '@traq-flavored-markdown/traq'
import { createRuntime } from '@traq-flavored-markdown/traq/browser'
import {
  type HtmlRendererOptions,
  createMessageView
} from '@traq-flavored-markdown/traq/renderer'
import 'katex/contrib/mhchem'

export const withDefaultAdapters = createPresentationAdapters({
  createHighlighter,
  createMathRenderer,
  mathOutput: 'html'
})

export async function createProcessors(
  origin: string,
  presentation: HtmlRendererOptions
) {
  const runtime = await createRuntime()
  try {
    const grammar = runtime.compile(v1)
    const view = createMessageView({
      ...withDefaultAdapters(presentation),
      origin
    })
    const render = (body: typeof view.standard) =>
      grammar.withOutput(combine({ body, links: view.resourceLinks }))

    return {
      document: grammar.withOutput(ast),
      standard: render(view.standard),
      condensed: render(view.condensed),
      endsWithLink: grammar.withOutput(view.endsWithStandaloneLink),
      extraction: grammar.withOutput(
        runtime.createMessageExtractor({ origin })
      ),
      embed: grammar.withOutput(references.embeddingPlan),
      restore: grammar.withOutput(references.unembeddedSource),
      mentionsUser
    }
  } catch (error) {
    runtime.dispose()
    throw error
  }
}

export type Processors = Awaited<ReturnType<typeof createProcessors>>
