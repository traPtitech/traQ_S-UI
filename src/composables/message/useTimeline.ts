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

// 展開済みの本文をすべて DOM に残すため、表示する履歴の件数を制限する。
const MAX_RENDERED_MESSAGES = 300

const useTimeline = (source: TimelineSource, snapshot?: TimelineSnapshot) => {
  const { messagesMap, extendMessagesMap, createMessageOwner } =
    useMessagesStore()
  const timeline = createTimeline(
    source,
    { messagesMap: messagesMap.value, extendMessagesMap, createMessageOwner },
    { snapshot, limit: MAX_RENDERED_MESSAGES }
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
  const additions = new Map<MessageId, symbol>()
  let queue = Promise.resolve()

  onScopeDispose(() => additions.clear())

  useMittListener(wsListener, 'CLIP_FOLDER_MESSAGE_ADDED', event => {
    if (event.folder_id !== folderId) return

    const id = event.message_id
    const token = Symbol()
    additions.set(id, token)
    const request = fetchMessage({ messageId: id }).catch(() => undefined)

    // 取得は並行し、表示にはイベントの順序を使う。削除・再追加された古い応答は破棄する。
    queue = queue.then(async () => {
      const message = await request
      if (additions.get(id) !== token) return

      additions.delete(id)
      if (message && messagesMap.value.has(id)) timeline.append(message)
    })
  })

  useMittListener(wsListener, 'CLIP_FOLDER_MESSAGE_DELETED', event => {
    if (event.folder_id !== folderId) return

    additions.delete(event.message_id)
    timeline.remove(event.message_id)
  })

  return timeline
}
