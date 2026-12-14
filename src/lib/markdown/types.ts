import type { ResourceLink } from '@traq-flavored-markdown/profile-traq/messages'

export type SourceRange = Readonly<{ from: number; to: number }>

export interface MarkdownRenderResult {
  rawText: string
  renderedText: string
  embeddings: ResourceLink[]
}
export type EmbeddingOrUrl = ResourceLink
export type EmbeddingFile = ResourceLink & { type: 'file' }
export type EmbeddingMessage = ResourceLink & { type: 'message' }
export type ExternalUrl = ResourceLink & { type: 'url' }
