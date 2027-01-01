import { onActivated, onDeactivated, onScopeDispose, watchEffect } from 'vue'

import { useEventListener } from '@vueuse/core'

import useMittListener from '/@/composables/utils/useMittListener'
import { channelSource, clipsSource } from '/@/lib/timeline/sources'
import { type TimelineSource, createTimeline } from '/@/lib/timeline/timeline'
import { wsListener } from '/@/lib/websocket'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, ClipFolderId, MessageId } from '/@/types/entity-ids'

import { useChannelMessageSync } from './useChannelMessageSync'

// 展開済みの本文をすべて DOM に残すため、表示する履歴の件数を制限する。
const MAX_RENDERED_MESSAGES = 300

const useTimeline = (source: TimelineSource) => {
  const { messagesMap, extendMessagesMap, createMessageOwner } =
    useMessagesStore()
  const timeline = createTimeline(
    source,
    { messagesMap: messagesMap.value, extendMessagesMap, createMessageOwner },
    { limit: MAX_RENDERED_MESSAGES }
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
  const cache = useChannelMessagesCache()
  const timeline = useTimeline(
    channelSource(channelId, cache.openLatest, entryId)
  )

  watchEffect(() => cache.remember(channelId, timeline.state))

  const syncPending = useChannelMessageSync(
    () => channelId,
    timeline.append,
    timeline.reconnect,
    () => !entryId && timeline.state.failed === 'initial'
  )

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

  return { ...timeline, syncPending }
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
