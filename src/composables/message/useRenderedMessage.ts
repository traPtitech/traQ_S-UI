import { type InjectionKey, type Ref, computed, shallowRef, watch } from 'vue'

import {
  type RenderedMessage,
  renderMessage
} from '/@/lib/markdown/renderMessage'
import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

import { useMessageDisplayState } from './useMessageDisplayState'

export const showMessageEmbeddings: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol('showMessageEmbeddings')

export const useRenderedMessage = (props: { messageId: MessageId }) => {
  const { messagesMap } = useMessagesStore()
  const result = shallowRef<RenderedMessage>()

  watch(
    () => {
      const message = messagesMap.value.get(props.messageId)
      return message && renderMessage(message)
    },
    async (rendering, _, onCleanup) => {
      if (!(rendering instanceof Promise)) {
        result.value = rendering
        return
      }

      result.value = undefined
      let cancelled = false
      onCleanup(() => {
        cancelled = true
      })

      const rendered = await rendering
      if (!cancelled) result.value = rendered
    },
    { immediate: true }
  )

  return {
    getExpandedCodeBlocks: useMessageDisplayState(result),
    content: computed(() => result.value?.content ?? ''),
    fileIds: computed(() => result.value?.fileIds ?? []),
    quoteMessageIds: computed(() => result.value?.quoteMessageIds ?? []),
    externalUrls: computed(() => result.value?.externalUrls ?? []),
    pending: computed(() => !result.value)
  }
}
