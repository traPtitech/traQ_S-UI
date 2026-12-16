import type { Message } from '@traptitech/traq'
import type { MarkdownRenderResult } from '@traptitech/traq-markdown-it'

import { isExternalUrl, isFile, isMessage } from '/@/lib/guard/embeddingOrUrl'

import { render } from './markdown'

const ignoredHosts = new Set(window.traQConfig.ogpIgnoreHostNames)

const canEmbed = (url: string) => {
  try {
    return !ignoredHosts.has(new URL(url).hostname)
  } catch {
    return false
  }
}

const extractContent = ({
  renderedText,
  embeddings
}: MarkdownRenderResult) => ({
  content: renderedText,
  fileIds: embeddings.filter(isFile).map(e => e.id),
  quoteMessageIds: embeddings.filter(isMessage).map(e => e.id),
  externalUrls: [
    ...new Set(
      embeddings
        .filter(isExternalUrl)
        .map(e => e.url)
        .filter(canEmbed)
    )
  ].slice(0, 2)
})

export type RenderedMessage = ReturnType<typeof extractContent>

// 編集でエンティティが差し替わると古い描画結果も破棄できる。
const cache = new WeakMap<Message, RenderedMessage | Promise<RenderedMessage>>()

export const renderMessage = (message: Message) => {
  // 再マウント時は最初の計測から本文と埋め込みを含める。
  const cached = cache.get(message)
  if (cached) return cached

  const rendering = render(message.content)
    .then(extractContent)
    .then(result => {
      cache.set(message, result)
      return result
    })
    .catch((error: unknown) => {
      cache.delete(message)
      throw error
    })

  cache.set(message, rendering)
  return rendering
}
