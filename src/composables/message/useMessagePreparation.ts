import { onDeactivated, onScopeDispose } from 'vue'

import { useQueryClient } from '@tanstack/vue-query'

import { createAnimationFrameController } from '/@/lib/dom/animationFrame'
import { renderMessage } from '/@/lib/markdown/renderMessage'
import { fileMetaOptions, ogpOptions } from '/@/queries/messageResources'
import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

const MAX_CONCURRENT_MESSAGES = 3

export const useMessagePreparation = () => {
  const client = useQueryClient()
  const { messagesMap, fetchMessage } = useMessagesStore()
  const frame = createAnimationFrameController()
  let candidates = new Set<MessageId>()
  const started = new Set<MessageId>()
  let running = 0

  const prepare = async (id: MessageId) => {
    const message = messagesMap.value.get(id)
    if (!message) return

    const rendered = await renderMessage(message)
    if (!candidates.has(id) || messagesMap.value.get(id) !== message) return

    await Promise.allSettled([
      ...rendered.fileIds.map(fileId =>
        client.prefetchQuery(fileMetaOptions(fileId))
      ),
      ...rendered.quoteMessageIds.map(messageId => fetchMessage({ messageId })),
      ...rendered.externalUrls.map(url => client.prefetchQuery(ogpOptions(url)))
    ])
  }

  const schedule = () => {
    if (frame.isActive || running >= MAX_CONCURRENT_MESSAGES) return
    if (started.size === candidates.size) return

    // Markdown の処理でスクロールを妨げないよう、フレームごとに1件ずつ開始する。
    frame.request(() => {
      for (const id of candidates) {
        if (started.has(id)) continue

        started.add(id)
        running++
        void prepare(id)
          .catch(() => undefined)
          .finally(() => {
            running--
            schedule()
          })

        schedule()
        break
      }
    })
  }

  const reset = () => {
    frame.cancel()
    candidates.clear()
    started.clear()
  }

  onDeactivated(reset)
  onScopeDispose(reset)

  return (ids: MessageId[]) => {
    candidates = new Set(ids)

    for (const id of started) {
      if (!candidates.has(id)) started.delete(id)
    }

    schedule()
  }
}
