import { computed, onActivated, onDeactivated, ref, watch } from 'vue'

import { useMainViewActivity } from '/@/composables/mainView/useMainViewActivity'
import { useWindowForeground } from '/@/composables/useWindowForeground'
import { timestampMicros } from '/@/lib/basic/date'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useViewStateSenderStore } from '/@/store/domain/viewStateSenderStore'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

type TimelineEnd =
  { type: 'unknown' } | { type: 'empty' } | { type: 'visible'; id: MessageId }

export const useTimelineReadState = (
  channelId: ChannelId,
  getEnd: () => TimelineEnd
) => {
  const { unreadChannelsMap, readThrough, refreshUnreadChannel } =
    useSubscriptionStore()
  const { messagesMap } = useMessagesStore()
  const { visibleLatest } = useViewStateSenderStore()
  const active = useMainViewActivity()
  const foreground = useWindowForeground()
  const mounted = ref(true)
  const owner = Symbol()
  const unread = computed(() => unreadChannelsMap.value.get(channelId))
  const firstUnreadId = ref<MessageId>()

  onActivated(() => {
    mounted.value = true
  })
  onDeactivated(() => {
    mounted.value = false
  })

  const visibleEnd = computed(() => {
    if (!mounted.value || active?.value === false || !foreground.value) return

    const end = getEnd()
    if (end.type === 'unknown') return
    if (end.type === 'empty') return null

    return messagesMap.value.get(end.id)
  })

  const latest = computed(() => {
    const message = visibleEnd.value
    if (!message) return

    // 再接続時は未読一覧が履歴の補完より先に届くことがある。
    if (
      unread.value &&
      timestampMicros(unread.value.updatedAt) >
        timestampMicros(message.createdAt)
    ) {
      return
    }

    return message
  })

  // 末尾の削除を取り逃した場合も照合する。同じ時刻の応答で再取得を繰り返さない。
  watch(
    [visibleEnd, () => unread.value?.updatedAt],
    ([end, updatedAt]) => {
      if (end !== undefined && updatedAt && !latest.value) {
        void refreshUnreadChannel(channelId)
      }
    },
    { immediate: true, flush: 'post' }
  )

  const viewingLatest = computed(() => !!latest.value)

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
    [latest, unread],
    ([message, channel]) => {
      if (!channel) return

      firstUnreadId.value = channel.oldestMessageId

      if (message) void readThrough(message)
    },
    { immediate: true, flush: 'post' }
  )

  return { firstUnreadId }
}
