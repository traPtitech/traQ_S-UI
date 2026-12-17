import { computed, onActivated, onDeactivated, ref, watch } from 'vue'

import { useDocumentVisibility, useWindowFocus } from '@vueuse/core'

import { useMainViewActivity } from '/@/composables/mainView/useMainViewActivity'
import { timestampMicros } from '/@/lib/basic/date'
import type { TimelineState } from '/@/lib/timeline/timeline'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useViewStateSenderStore } from '/@/store/domain/viewStateSenderStore'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

export const useTimelineReadState = (
  channelId: ChannelId,
  state: TimelineState
) => {
  const { unreadChannelsMap, deleteUnreadChannelWithSend } =
    useSubscriptionStore()
  const { messagesMap } = useMessagesStore()
  const { visibleLatest } = useViewStateSenderStore()
  const active = useMainViewActivity()
  const visibility = useDocumentVisibility()
  const focused = useWindowFocus()
  const mounted = ref(true)
  const visibleId = ref<MessageId>()
  const owner = Symbol()
  const unread = computed(() => unreadChannelsMap.value.get(channelId))
  const firstUnreadId = ref<MessageId>()

  onActivated(() => {
    mounted.value = true
  })
  onDeactivated(() => {
    mounted.value = false
    visibleId.value = undefined
  })

  const viewingLatest = computed(() => {
    const id = visibleId.value
    if (
      !id ||
      state.ids.at(-1) !== id ||
      state.hasNewer ||
      !state.synchronized
    ) {
      return false
    }

    const message = messagesMap.value.get(id)
    if (!message) return false

    // 再接続時は未読一覧が履歴の補完より先に届くことがある。
    if (
      unread.value &&
      timestampMicros(unread.value.updatedAt) >
        timestampMicros(message.createdAt)
    ) {
      return false
    }

    return (
      mounted.value &&
      active?.value !== false &&
      focused.value &&
      visibility.value === 'visible'
    )
  })

  watch(
    viewingLatest,
    (viewing, _, onCleanup) => {
      if (!viewing) return

      visibleLatest.value.set(owner, channelId)
      onCleanup(() => visibleLatest.value.delete(owner))
    },
    { flush: 'sync' }
  )

  watch(
    [viewingLatest, unread],
    ([viewing, channel]) => {
      if (!channel) return

      firstUnreadId.value ??= channel.oldestMessageId
      if (viewing) void deleteUnreadChannelWithSend(channelId)
    },
    { immediate: true, flush: 'post' }
  )

  return { visibleId, firstUnreadId }
}
