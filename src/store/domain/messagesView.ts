import type { EmbeddingOrUrl } from '@traptitech/traq-markdown-it'

import { ref } from 'vue'

import { useQueryClient } from '@tanstack/vue-query'
import { acceptHMRUpdate, defineStore } from 'pinia'

import { isFile, isMessage } from '/@/lib/guard/embeddingOrUrl'
import { render } from '/@/lib/markdown/markdown'
import { previewUrls } from '/@/lib/markdown/previewUrls'
import { fileMetaOptions, ogpOptions } from '/@/queries/messageResources'
import { useMessagesStore } from '/@/store/entities/messages'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { MessageId } from '/@/types/entity-ids'

/**
 * メッセージの表示に必要な情報を取得したりパースしたりする
 */
const useMessagesViewPinia = defineStore('domain/messagesView', () => {
  const queryClient = useQueryClient()
  const messagesStore = useMessagesStore()

  const renderedContentMap = ref(new Map<MessageId, string>())
  const embeddingsMap = ref(new Map<MessageId, EmbeddingOrUrl[]>())

  const renderMessageContent = async (messageId: string) => {
    const message = await messagesStore.fetchMessage({ messageId })
    const rendered = await render(message.content)

    const filePromises = rendered.embeddings
      .filter(isFile)
      .map(e => queryClient.query(fileMetaOptions(e.id)))

    const messagePromises = rendered.embeddings
      .filter(isMessage)
      .map(async e => {
        try {
          const message = await messagesStore.fetchMessage({
            messageId: e.id
          })

          const rendered = await render(message.content)
          renderedContentMap.value.set(message.id, rendered.renderedText)
          embeddingsMap.value.set(message.id, rendered.embeddings)
        } catch {
          // TODO: エラー処理、無効な埋め込みの扱いを考える必要あり
        }
      })
    const urlPromises = previewUrls(rendered.embeddings).map(url =>
      queryClient.query(ogpOptions(url))
    )

    await Promise.allSettled([
      ...filePromises,
      ...messagePromises,
      ...urlPromises
    ])

    renderedContentMap.value.set(messageId, rendered.renderedText)
    embeddingsMap.value.set(messageId, rendered.embeddings)
  }

  const resetRenderedContent = () => {
    renderedContentMap.value.clear()
    embeddingsMap.value.clear()
  }

  return {
    renderedContentMap,
    embeddingsMap,
    renderMessageContent,
    resetRenderedContent
  }
})

export const useMessagesView = convertToRefsStore(useMessagesViewPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMessagesViewPinia, import.meta.hot))
}
