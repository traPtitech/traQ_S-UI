import {
  analyzeForEditing,
  describeSource
} from '@traq-flavored-markdown/profile-traq/editor'

import { markdownParser } from './syntax'

export { isLiteralSource } from '@traq-flavored-markdown/profile-traq/editor'
export type {
  SourceAnalysis as MarkdownSourceAnalysis,
  SourceNode as MarkdownSourceNode
} from '@traq-flavored-markdown/sdk/editor'

export const analyzeMarkdownSource = (source: string) =>
  describeSource(analyzeForEditing(markdownParser.parseWithSyntax(source)))
