import {
  type ComponentPublicInstance,
  type InjectionKey,
  type Ref,
  computed,
  inject,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  watch
} from 'vue'

import { useIntersectionObserver } from '@vueuse/core'

import { useRetainedMessage } from '/@/composables/message/useRetainedMessage'
import apis, { buildUserIconPath } from '/@/lib/apis'
import { useMessagesStore } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import type { MessageId } from '/@/types/entity-ids'

const batchSize = 200
type RequestParentMessage = (id: MessageId) => void
const requestKey: InjectionKey<Ref<RequestParentMessage | undefined>> = Symbol()

export const provideThreadParentMessages = () => {
  const { messagesMap, extendMessagesMap } = useMessagesStore()
  const request = shallowRef<RequestParentMessage>()
  provide(requestKey, request)

  let controller: AbortController | undefined
  onScopeDispose(() => controller?.abort())

  return (enabled: boolean) => {
    controller?.abort()
    request.value = undefined
    if (!enabled) return

    controller = new AbortController()
    const { signal } = controller
    const requested = new Set<MessageId>()
    const pending: MessageId[] = []

    const load = async (ids: MessageId[]) => {
      try {
        const { data } = await apis.queryMessages(
          { messageIds: ids },
          { signal }
        )
        if (!signal.aborted) {
          extendMessagesMap(
            data.filter(message => !messagesMap.value.has(message.id))
          )
        }
      } catch {
        // タブの再表示や再接続で再試行する。
      }
    }

    const flush = () => {
      if (signal.aborted) return

      while (pending.length) {
        void load(pending.splice(0, batchSize))
      }
    }

    request.value = id => {
      if (requested.has(id) || messagesMap.value.has(id)) return

      requested.add(id)
      pending.push(id)
      if (pending.length === 1) requestAnimationFrame(flush)
    }
  }
}

export default function useThreadParentMessage(
  getMessageId: () => MessageId,
  card: Readonly<Ref<ComponentPublicInstance | null>>
) {
  const parent = useRetainedMessage(getMessageId)
  const { usersMap } = useUsersStore()
  const request = inject(requestKey, null)

  if (request) {
    const isVisible = ref(false)

    useIntersectionObserver(card, ([entry]) => {
      isVisible.value = entry?.isIntersecting ?? false
    })

    watch(
      [getMessageId, isVisible, request],
      ([messageId, visible, requestMessage]) => {
        if (visible) requestMessage?.(messageId)
      }
    )
  }

  return computed(() => {
    const message = parent.value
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
