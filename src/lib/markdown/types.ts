import type { MessageResourceLink } from '@traq-flavored-markdown/profile-traq/messages'

export type SourceRange = Readonly<{ from: number; to: number }>

export interface MarkdownRenderResult {
  rawText: string
  renderedText: string
  embeddings: EmbeddingOrUrl[]
}
export type EmbeddingOrUrl = MessageResourceLink
export type EmbeddingFile = MessageResourceLink & { type: 'file' }
export type EmbeddingMessage = MessageResourceLink & { type: 'message' }
export type ExternalUrl = Extract<MessageResourceLink, { type: 'url' }>
