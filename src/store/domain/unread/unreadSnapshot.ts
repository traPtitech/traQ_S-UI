import type { UnreadChannel } from '@traptitech/traq'

import { timestampMicros } from '/@/lib/basic/date'
import { compareMessagePosition } from '/@/lib/messagePosition'
import type { MessageReadEvent } from '/@/lib/websocket/events'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import {
  type Arrival,
  addUnread,
  oldestPosition,
  readEffect
} from './unreadChannel'

type ReadBoundary = { sequence: number; until: MessageReadEvent['until'] }
type ChannelSnapshot = {
  entry: UnreadChannel | undefined
  includedThrough: number
  receivedThrough: number
}

export type Lookup = {
  unread: UnreadChannel | undefined
  until: MessageReadEvent['until']
}

/** 未読一覧の取得中に届いた変更を応答に反映するため取得ごとに作成 */
export const createUnreadChanges = () => ({
  lookups: new Map<ChannelId, Lookup>(),
  snapshots: new Map<ChannelId, ChannelSnapshot>(),
  arrivals: new Map<MessageId, Arrival>(),
  reads: new Map<ChannelId, MessageReadEvent['until']>()
})

type Changes = ReturnType<typeof createUnreadChanges>

/**
 * 新着を未読に加算するか判定
 *
 * 本文の到着順による二重加算を防ぐため一覧取得の開始時と完了時の WS 受信番号を比較
 * 集計に含まれるか確定できない場合は `reconcile` を返す
 */
export const classifyArrival = (
  { message, sequence }: Arrival,
  { includedThrough, receivedThrough, entry }: ChannelSnapshot,
  read?: ReadBoundary
): 'add' | 'ignore' | 'reconcile' => {
  if (sequence <= includedThrough) return 'ignore'
  if (read?.until?.id === message.id) return 'ignore'
  if (entry?.oldestMessageId === message.id) return 'ignore'

  if (
    read &&
    sequence <= read.sequence &&
    (!read.until || compareMessagePosition(message, read.until) <= 0)
  ) {
    return 'ignore'
  }

  if (sequence > receivedThrough || !entry) return 'add'

  if (
    timestampMicros(message.createdAt) > timestampMicros(entry.updatedAt) ||
    compareMessagePosition(message, oldestPosition(entry)) < 0
  ) {
    return 'add'
  }

  // 最古の投稿以外は集計に含まれるか ID で判別できないため再照合
  return 'reconcile'
}

/**
 * 未読一覧と新着・既読イベントを統合するための状態を管理
 *
 * `merge` は取得中の変更を一覧に重ねて以後の新着判定の基準も更新
 *
 * @param initialSequence 前のセッションで最後に受信した投稿の受信番号
 */
export const createUnreadSnapshot = (initialSequence = 0) => {
  const boundaries = new Map<ChannelId, ReadBoundary>()
  let includedThrough = initialSequence
  let channels = new Map<ChannelId, ChannelSnapshot>()

  const recordRead = (
    { id, until }: MessageReadEvent,
    sequence: number,
    changes?: Changes
  ) => {
    const previous = boundaries.get(id)
    if (
      previous?.until &&
      until &&
      compareMessagePosition(previous.until, until) > 0
    ) {
      return false
    }

    boundaries.set(id, { sequence, until })
    changes?.reads.set(id, until)
    return true
  }

  const recordChannel = (
    id: ChannelId,
    result: ChannelSnapshot,
    changes?: Changes
  ) => {
    channels.set(id, result)
    changes?.snapshots.set(id, result)
  }

  const classify = (arrival: Arrival) => {
    const id = arrival.message.channelId
    const snapshot = channels.get(id) ?? {
      includedThrough,
      receivedThrough: includedThrough,
      entry: undefined
    }
    return classifyArrival(arrival, snapshot, boundaries.get(id))
  }

  const merge = (
    data: UnreadChannel[],
    sequence: number,
    receivedThrough: number,
    changes: Changes
  ) => {
    includedThrough = sequence
    channels = new Map()

    // 既読通知だけでは新着の受信番号が進まないため取得中の既読境界を維持
    for (const [id, boundary] of boundaries) {
      if (boundary.sequence <= sequence && !changes.reads.has(id)) {
        boundaries.delete(id)
      }
    }

    for (const entry of data) {
      channels.set(entry.channelId, { includedThrough, receivedThrough, entry })
    }

    // 応答順によらず一覧の取得開始後に始まった個別照合を優先
    for (const [id, result] of changes.snapshots) channels.set(id, result)

    const next = new Map<ChannelId, UnreadChannel>()
    let needsReconciliation = false

    for (const [id, { entry }] of channels) {
      if (!entry) continue

      if (changes.reads.has(id)) {
        const effect = readEffect(entry, changes.reads.get(id))
        if (effect === 'delete') {
          channels.delete(id)
          continue
        }

        if (effect === 'reconcile') needsReconciliation = true
      }

      next.set(id, entry)
    }

    for (const arrival of changes.arrivals.values()) {
      const effect = classify(arrival)
      const id = arrival.message.channelId

      if (effect === 'add') next.set(id, addUnread(next.get(id), arrival))
      if (effect === 'reconcile') needsReconciliation = true
    }

    return { next, needsReconciliation }
  }

  return {
    recordRead,
    recordChannel,
    classify,
    merge,
    includes: (sequence: number) => sequence <= includedThrough
  }
}
