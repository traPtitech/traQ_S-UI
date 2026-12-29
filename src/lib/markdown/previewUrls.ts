import type { EmbeddingOrUrl } from '@traptitech/traq-markdown-it'

import { isExternalUrl } from '/@/lib/guard/embeddingOrUrl'

const ignoredHosts = new Set(window.traQConfig.ogpIgnoreHostNames)

const canEmbed = (url: string) => {
  try {
    return !ignoredHosts.has(new URL(url).hostname)
  } catch {
    return false
  }
}

export const previewUrls = (embeddings: readonly EmbeddingOrUrl[]) =>
  [
    ...new Set(
      embeddings
        .filter(isExternalUrl)
        .map(e => e.url)
        .filter(canEmbed)
    )
  ].slice(0, 2)
