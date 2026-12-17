import { onActivated, onDeactivated, onScopeDispose, watchEffect } from 'vue'

import { useEventListener } from '@vueuse/core'

import useMittListener from '/@/composables/utils/useMittListener'
import { channelSource, clipsSource } from '/@/lib/timeline/sources'
import {
  type TimelineSnapshot,
  type TimelineSource,
  createTimeline
} from '/@/lib/timeline/timeline'
import { wsListener } from '/@/lib/websocket'
import { useChannelSnapshots } from '/@/store/domain/channelSnapshots'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, ClipFolderId, MessageId } from '/@/types/entity-ids'

const useTimeline = (source: TimelineSource, snapshot?: TimelineSnapshot) => {
  const { messagesMap, extendMessagesMap, createMessageOwner } =
    useMessagesStore()
  const timeline = createTimeline(
    source,
    { messagesMap: messagesMap.value, extendMessagesMap, createMessageOwner },
    { snapshot }
  )

  useMittListener(messageMitt, 'deleteMessage', timeline.remove)
  onScopeDispose(timeline.dispose)
  void timeline.load('initial')

  return timeline
}

export const useChannelTimeline = (
  channelId: ChannelId,
  entryId?: MessageId
) => {
  const snapshots = useChannelSnapshots()
  const timeline = useTimeline(
    channelSource(channelId, entryId),
    entryId ? undefined : snapshots.restore(channelId)
  )

  watchEffect(() => snapshots.remember(channelId, timeline.state))

  useMittListener(messageMitt, 'addMessage', ({ message }) => {
    if (message.channelId === channelId) timeline.append(message)
  })

  useMittListener(messageMitt, 'reconnect', timeline.reconnect)
  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'visible') void timeline.reconnect()
  })

  let deactivated = false
  onDeactivated(() => {
    deactivated = true
  })
  onActivated(() => {
    if (deactivated) void timeline.reconnect()
    deactivated = false
  })

  return timeline
}

export const useClipsTimeline = (folderId: ClipFolderId) => {
  const timeline = useTimeline(clipsSource(folderId))
  const { fetchMessage, messagesMap } = useMessagesStore()
  let queue = Promise.resolve()

  useMittListener(wsListener, 'CLIP_FOLDER_MESSAGE_ADDED', event => {
    if (event.folder_id !== folderId) return

    queue = queue
      .then(async () => {
        const message = await fetchMessage({ messageId: event.message_id })
        if (messagesMap.value.has(message.id)) timeline.append(message)
      })
      .catch(() => undefined)
  })

  useMittListener(wsListener, 'CLIP_FOLDER_MESSAGE_DELETED', event => {
    if (event.folder_id !== folderId) return

    queue = queue.then(() => timeline.remove(event.message_id))
  })

  return timeline
}
