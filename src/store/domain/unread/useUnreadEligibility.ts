import { onScopeDispose } from 'vue'

import { detectMentionOfMe } from '/@/lib/markdown/detector'
import { wsListener } from '/@/lib/websocket'
import type {
  ChannelSubscribersChangedEvent,
  ChannelUpdatedEvent
} from '/@/lib/websocket/events'
import { useMeStore } from '/@/store/domain/me'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useViewStatesStore } from '/@/store/domain/viewStates'
import { useChannelsStore } from '/@/store/entities/channels'
import type { MessageArrival } from '/@/store/entities/messages'
import type { ChannelId } from '/@/types/entity-ids'

type Eligibility =
  | { type: 'ignore' }
  | { type: 'reconcile'; reason?: 'syncFailed' }
  | { type: 'unread'; noticeable: boolean }

/**
 * 新着の受信後に未読判定の条件が変わったかを記録
 *
 * 本文の取得順に依存しないよう変更時点の最後の受信番号を境界にする
 */
const createChangeTracker = <Key>(getCreationSequence: () => number) => {
  const changes = new Map<Key, number>()

  return {
    record: (key: Key) => {
      changes.set(key, getCreationSequence())
    },
    hasChangedSince: (key: Key, sequence: number) =>
      sequence <= (changes.get(key) ?? 0),
    clear: () => changes.clear()
  }
}

/**
 * 新着の受信時点で未読の対象だったかを判定
 *
 * 本文の取得中や同期待ちに判定条件が変わった投稿はサーバーの集計で補完
 * 再接続時の一覧は切断中の変更も含むため変更通知と区別して扱う
 */
export const useUnreadEligibility = (getCreationSequence: () => number) => {
  const { myId, detail } = useMeStore()
  const {
    channelsMap,
    dmChannelsMap,
    isChannelUpdating,
    waitForCurrentSync: waitForChannelSync
  } = useChannelsStore()
  const {
    monitoringChannels,
    onMonitoringChange,
    waitForCurrentSync: waitForViewSync
  } = useViewStatesStore()
  const {
    isChannelSubscribed,
    isSubscriptionPending,
    onSubscriptionSettled,
    waitForCurrentSync: waitForSubscriptionSync
  } = useSubscriptionStore()

  const viewChanges = createChangeTracker<ChannelId | undefined>(
    getCreationSequence
  )
  const subscriptionChanges =
    createChangeTracker<ChannelId>(getCreationSequence)
  const channelChanges = createChangeTracker<ChannelId>(getCreationSequence)

  const onSubscribersChanged = ({ id }: ChannelSubscribersChangedEvent) =>
    subscriptionChanges.record(id)
  const onChannelUpdated = ({ id }: ChannelUpdatedEvent) =>
    channelChanges.record(id)

  const reset = () => {
    viewChanges.clear()
    subscriptionChanges.clear()
    channelChanges.clear()
  }

  onMonitoringChange(viewChanges.record)
  onSubscriptionSettled(subscriptionChanges.record)
  wsListener.on('CHANNEL_SUBSCRIBERS_CHANGED', onSubscribersChanged)
  wsListener.on('CHANNEL_UPDATED', onChannelUpdated)
  wsListener.on('reset', reset)

  onScopeDispose(() => {
    wsListener.off('CHANNEL_SUBSCRIBERS_CHANGED', onSubscribersChanged)
    wsListener.off('CHANNEL_UPDATED', onChannelUpdated)
    wsListener.off('reset', reset)
  })

  const wasMonitoring = async (id: ChannelId, sequence: number) => {
    await waitForViewSync()

    if (
      viewChanges.hasChangedSince(id, sequence) ||
      viewChanges.hasChangedSince(undefined, sequence)
    ) {
      return undefined
    }

    return monitoringChannels.value.has(id)
  }

  const classifyMessage = async ({
    message,
    isCiting,
    sequence
  }: MessageArrival): Promise<Eligibility> => {
    if (myId.value === message.userId) return { type: 'ignore' }

    const { channelId } = message

    try {
      const [monitoring] = await Promise.all([
        wasMonitoring(channelId, sequence),
        waitForChannelSync()
      ])

      if (monitoring === undefined) return { type: 'reconcile' }
      if (monitoring) return { type: 'ignore' }

      if (
        isChannelUpdating(channelId) ||
        channelChanges.hasChangedSince(channelId, sequence)
      ) {
        return { type: 'reconcile' }
      }

      const channel = channelsMap.value.get(channelId)
      const isDM = dmChannelsMap.value.has(channelId)

      // 新規 DM では本文の取得がチャンネル作成通知を追い越すことがある
      if (!channel && !isDM) return { type: 'reconcile' }

      if (isCiting || channel?.force) {
        return { type: 'unread', noticeable: true }
      }

      // サーバーは投稿時のメンションで未読を登録するため編集済みの本文は再照合
      if (message.createdAt !== message.updatedAt) return { type: 'reconcile' }

      const noticeable = detectMentionOfMe(
        message.content,
        myId.value ?? '',
        detail.value?.groups ?? []
      )

      if (!noticeable && !isDM) {
        await waitForSubscriptionSync()

        // 投稿時にどの設定が適用されたかは保存の完了順からは判断できない
        if (
          isSubscriptionPending(channelId) ||
          subscriptionChanges.hasChangedSince(channelId, sequence)
        ) {
          return { type: 'reconcile' }
        }

        if (!isChannelSubscribed(channelId)) return { type: 'ignore' }
      }

      return { type: 'unread', noticeable }
    } catch {
      return { type: 'reconcile', reason: 'syncFailed' }
    }
  }

  return { classifyMessage }
}
