import { computed, onScopeDispose, watch } from 'vue'

import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

export const useRetainedMessage = (getId: () => MessageId | undefined) => {
  const { messagesMap, createMessageOwner } = useMessagesStore()
  const owner = createMessageOwner()

  watch(
    getId,
    (id, previous) => {
      if (id) owner.add(id)
      if (previous) owner.delete(previous)
    },
    { immediate: true, flush: 'sync' }
  )
  onScopeDispose(owner.dispose)

  return computed(() => {
    const id = getId()
    return id ? messagesMap.value.get(id) : undefined
  })
}
