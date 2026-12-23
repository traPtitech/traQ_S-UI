import type { SourceAnalysis } from '@traq-flavored-markdown/editor-core'
import type { ReferenceReplacement } from '@traq-flavored-markdown/editor-vue'
import { endsWithStandaloneLink } from '@traq-flavored-markdown/profile-traq/messages'

import { isLiteralSource } from '../markdown/analysis'
import { markdownParser } from '../markdown/syntax'
import { type InputPart, parseInput, serializeInput } from '../references'
import {
  analyzeProjectedInput,
  partsToProjectedText
} from '../references/projection'

export const planMessageReferenceReplacements = (
  parts: readonly InputPart[],
  analysis?: SourceAnalysis
): ReferenceReplacement[] => {
  if (!parts.some(part => part.type === 'reference')) return []

  const projectedText = partsToProjectedText(parts)

  const ranges = (
    analysis?.source === projectedText
      ? analysis
      : analyzeProjectedInput(projectedText)
  ).nodes
    .filter(isLiteralSource)
    .map(node => node.range)
    .sort((a, b) => a.from - b.from)

  const replacements: ReferenceReplacement[] = []
  let offset = 0
  let rangeIndex = 0

  for (const [index, part] of parts.entries()) {
    while ((ranges[rangeIndex]?.to ?? Infinity) <= offset) rangeIndex++
    const range = ranges[rangeIndex]

    if (
      part.type === 'reference' &&
      range &&
      range.from <= offset &&
      offset < range.to
    ) {
      replacements.push({ index, text: part.reference.raw })
    }

    offset += part.type === 'text' ? part.text.length : 1
  }

  return replacements
}

export const normalizeMessageParts = (
  parts: readonly InputPart[]
): InputPart[] => {
  const normalized = [...parts]

  for (const { index, text } of planMessageReferenceReplacements(parts)) {
    normalized[index] = { type: 'text', text }
  }

  return normalized
}

export const normalizeMessageSource = (source: string) =>
  serializeInput(normalizeMessageParts(parseInput(source, 'message')))

export const createMessageContentBuilder = (
  source: string,
  embeddingOrigin: string
) => {
  const trimmed = source.trimEnd()
  const endsWithEmbed =
    trimmed !== '' &&
    endsWithStandaloneLink(markdownParser.parse(trimmed), embeddingOrigin)
  const text = endsWithEmbed ? trimmed : source
  const delimiter = trimmed === '' || endsWithEmbed ? '\n' : '\n\n'

  return (fileUrls: readonly string[]) =>
    [text, fileUrls.join('\n')].filter(Boolean).join(delimiter)
}
