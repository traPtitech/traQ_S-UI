import { watch } from 'vue'

import { defineStore } from 'pinia'

import {
  DEFAULT_PAGE_SIZE,
  type TimelineSnapshot,
  type TimelineState
} from '/@/lib/timeline/timeline'
import { useMeStore } from '/@/store/domain/me'
import { useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId } from '/@/types/entity-ids'

const MAX_CHANNELS = 30

export const useChannelSnapshots = defineStore(
  'domain/channelSnapshots',
  () => {
    const { myId } = useMeStore()
    const { messagesMap } = useMessagesStore()
    const snapshots = new Map<ChannelId, TimelineSnapshot>()

    watch(myId, () => snapshots.clear(), { flush: 'sync' })

    const restore = (channelId: ChannelId) => {
      const snapshot = snapshots.get(channelId)
      if (!snapshot) return

      snapshots.delete(channelId)

      // 非表示中の投稿を保持し続けず、途中に欠落のあるページは再取得
      if (
        !snapshot.ids.every(
          id => messagesMap.value.get(id)?.channelId === channelId
        )
      ) {
        return
      }

      snapshots.set(channelId, snapshot)
      return snapshot
    }

    const remember = (channelId: ChannelId, state: TimelineState) => {
      if (!state.synchronized || state.hasNewer) return

      snapshots.delete(channelId)
      if (!state.ids.length) return

      snapshots.set(channelId, {
        ids: state.ids.slice(-DEFAULT_PAGE_SIZE),
        hasOlder: state.hasOlder || state.ids.length > DEFAULT_PAGE_SIZE
      })

      if (snapshots.size > MAX_CHANNELS) {
        const oldest = snapshots.keys().next()
        if (!oldest.done) snapshots.delete(oldest.value)
      }
    }

    return { restore, remember }
  }
)
