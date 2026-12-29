import type { Message } from '@traptitech/traq'
import type { MarkdownRenderResult } from '@traptitech/traq-markdown-it'

import { type ComputedRef, computed } from 'vue'

import { isFile, isMessage } from '/@/lib/guard/embeddingOrUrl'

import { prepareMarkdown, renderIfReady } from './markdown'
import { previewUrls } from './previewUrls'

const extractContent = ({
  renderedText,
  embeddings
}: MarkdownRenderResult) => ({
  content: renderedText,
  fileIds: embeddings.filter(isFile).map(e => e.id),
  quoteMessageIds: embeddings.filter(isMessage).map(e => e.id),
  externalUrls: previewUrls(embeddings)
})

export type RenderedMessage = ReturnType<typeof extractContent>

const renderPlainText = (text: string, error: unknown): RenderedMessage => {
  // eslint-disable-next-line no-console
  console.error('メッセージの描画に失敗しました', error)

  // MarkdownContent は v-html で表示するため、原文もエスケープする。
  const element = document.createElement('div')
  element.textContent = text

  return {
    content: element.innerHTML.replace(/\r\n?|\n/g, '<br>'),
    fileIds: [],
    quoteMessageIds: [],
    externalUrls: []
  }
}

// チャンネルのパスやスタンプなど、描画時に参照した情報の変更にも追従する。
const cache = new WeakMap<Message, ComputedRef<RenderedMessage | undefined>>()

export const renderMessage = (
  message: Message
): RenderedMessage | Promise<RenderedMessage> => {
  let rendered = cache.get(message)

  if (!rendered) {
    rendered = computed(() => {
      const result = renderIfReady(message.content)
      return result && extractContent(result)
    })

    cache.set(message, rendered)
  }

  try {
    return (
      rendered.value ??
      prepareMarkdown().then(
        () => renderMessage(message),
        error => renderPlainText(message.content, error)
      )
    )
  } catch (error) {
    cache.delete(message)
    return renderPlainText(message.content, error)
  }
}
