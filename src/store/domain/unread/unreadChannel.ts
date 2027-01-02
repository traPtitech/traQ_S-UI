import type { Message, UnreadChannel } from '@traptitech/traq'

import { timestampMicros } from '/@/lib/basic/date'
import { compareMessagePosition } from '/@/lib/messagePosition'
import type { MessageReadEvent } from '/@/lib/websocket/events'

export type Arrival = {
  message: Pick<Message, 'id' | 'channelId' | 'createdAt'>
  /** 本文の取得順が前後しても受信順を追えるよう `MESSAGE_CREATED` の受信時に採番 */
  sequence: number
  noticeable: boolean
}

export const oldestPosition = (unread: UnreadChannel) => ({
  id: unread.oldestMessageId,
  createdAt: unread.since
})

/**
 * 未集計の新着をチャンネルの未読に加算
 *
 * 本文の到着順にかかわらず投稿日時と ID から最古の未読を選ぶ
 */
export const addUnread = (
  current: UnreadChannel | undefined,
  { message, noticeable }: Arrival
): UnreadChannel => {
  if (!current) {
    return {
      channelId: message.channelId,
      count: 1,
      noticeable,
      since: message.createdAt,
      updatedAt: message.createdAt,
      oldestMessageId: message.id
    }
  }

  const first = oldestPosition(current)
  const oldest = compareMessagePosition(message, first) < 0 ? message : first

  return {
    ...current,
    count: current.count + 1,
    noticeable: current.noticeable || noticeable,
    since: oldest.createdAt,
    oldestMessageId: oldest.id,
    updatedAt:
      timestampMicros(message.createdAt) > timestampMicros(current.updatedAt)
        ? message.createdAt
        : current.updatedAt
  }
}

/**
 * 既読位置から未読集計の維持・削除・再照合を判定
 *
 * 残る未読の件数や最初の ID が確定できない場合は `reconcile` で再照合を要求
 */
export const readEffect = (
  unread: UnreadChannel | undefined,
  until: MessageReadEvent['until']
): 'unchanged' | 'delete' | 'reconcile' => {
  if (!unread) return 'unchanged'
  if (
    !until ||
    timestampMicros(unread.updatedAt) < timestampMicros(until.createdAt)
  ) {
    return 'delete'
  }

  if (compareMessagePosition(oldestPosition(unread), until) > 0) {
    return 'unchanged'
  }

  return unread.count === 1 ? 'delete' : 'reconcile'
}
