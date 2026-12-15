import {
  type ComponentPublicInstance,
  type InjectionKey,
  type Ref,
  computed,
  inject,
  provide,
  ref,
  shallowRef,
  watch
} from 'vue'

import { useIntersectionObserver } from '@vueuse/core'

import { buildUserIconPath } from '/@/lib/apis'
import { useMessagesStore } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import type { MessageId } from '/@/types/entity-ids'

const requestedMessageIdsKey: InjectionKey<Ref<Set<MessageId> | undefined>> =
  Symbol()

export const provideThreadParentMessages = () => {
  const requestedMessageIds = shallowRef<Set<MessageId>>()
  provide(requestedMessageIdsKey, requestedMessageIds)

  return (enabled: boolean) => {
    requestedMessageIds.value = enabled ? new Set() : undefined
  }
}

export default function useThreadParentMessage(
  getMessageId: () => MessageId,
  card: Readonly<Ref<ComponentPublicInstance | null>>
) {
  const { messagesMap, fetchMessage } = useMessagesStore()
  const { usersMap } = useUsersStore()
  const requestedMessageIds = inject(requestedMessageIdsKey, null)

  if (requestedMessageIds) {
    const isVisible = ref(false)

    useIntersectionObserver(card, ([entry]) => {
      isVisible.value = entry?.isIntersecting ?? false
    })

    watch(
      [getMessageId, isVisible, requestedMessageIds],
      async ([messageId, visible, requested]) => {
        if (
          !visible ||
          !requested ||
          requested.has(messageId) ||
          messagesMap.value.has(messageId)
        ) {
          return
        }

        requested.add(messageId)

        try {
          await fetchMessage({ messageId })
        } catch {
          // タブの再表示や再接続で再試行する。
        }
      }
    )
  }

  return computed(() => {
    const message = messagesMap.value.get(getMessageId())
    if (!message) return undefined

    const author = usersMap.value.get(message.userId)

    return {
      authorName: author?.name,
      authorIconUrl: author?.iconFileId
        ? buildUserIconPath(author.iconFileId)
        : undefined,
      content: message.content,
      createdAt: message.createdAt
    }
  })
}
