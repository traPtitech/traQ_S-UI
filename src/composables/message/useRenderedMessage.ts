import type { Message } from '@traptitech/traq'
import type { MarkdownRenderResult } from '@traptitech/traq-markdown-it'

import { computed, shallowRef, watch } from 'vue'

import { isExternalUrl, isFile, isMessage } from '/@/lib/guard/embeddingOrUrl'
import { render } from '/@/lib/markdown/markdown'
import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

// 編集でエンティティが差し替わると古い描画結果も破棄できる。
const cache = new WeakMap<Message, Promise<MarkdownRenderResult>>()
const ignoredHosts = new Set(window.traQConfig.ogpIgnoreHostNames)

const canEmbed = (url: string) => {
  try {
    return !ignoredHosts.has(new URL(url).hostname)
  } catch {
    return false
  }
}

export const useRenderedMessage = (props: { messageId: MessageId }) => {
  const { messagesMap } = useMessagesStore()
  const result = shallowRef<MarkdownRenderResult>()

  watch(
    () => messagesMap.value.get(props.messageId),
    async (message, _, onCleanup) => {
      result.value = undefined
      if (!message) return

      let cancelled = false
      onCleanup(() => {
        cancelled = true
      })

      const rendering = cache.get(message) ?? render(message.content)
      cache.set(message, rendering)

      try {
        const rendered = await rendering
        if (!cancelled) result.value = rendered
      } catch (error) {
        cache.delete(message)
        // eslint-disable-next-line no-console
        console.error('メッセージの描画に失敗しました', error)
      }
    },
    { immediate: true }
  )

  const embeddings = computed(() => result.value?.embeddings ?? [])
  const content = computed(() => result.value?.renderedText ?? '')
  const fileIds = computed(() => embeddings.value.filter(isFile).map(e => e.id))
  const quoteMessageIds = computed(() =>
    embeddings.value.filter(isMessage).map(e => e.id)
  )
  const externalUrls = computed(() =>
    [
      ...new Set(
        embeddings.value
          .filter(isExternalUrl)
          .map(e => e.url)
          .filter(canEmbed)
      )
    ].slice(0, 2)
  )

  return {
    content,
    fileIds,
    quoteMessageIds,
    externalUrls,
    pending: computed(() => !result.value)
  }
}
