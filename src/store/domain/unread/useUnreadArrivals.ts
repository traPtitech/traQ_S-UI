import { onScopeDispose } from 'vue'

import {
  type MessageArrival,
  type MessageReception,
  messageMitt
} from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

import type { Arrival } from './unreadChannel'
import type {
  createUnreadChanges,
  createUnreadSnapshot
} from './unreadSnapshot'
import { useUnreadEligibility } from './useUnreadEligibility'

type Options = {
  getCreationSequence: () => number
  getSnapshot: () => ReturnType<typeof createUnreadSnapshot>
  getChanges: () => ReturnType<typeof createUnreadChanges> | undefined
  add: (arrival: Arrival) => void
  reconcile: (reason?: 'syncFailed') => void
}

/**
 * 新着通知の受信から未読への加算までを管理
 *
 * 本文取得や購読判定を待つ間の削除を検知するため受信時点から投稿を追跡
 */
export const useUnreadArrivals = ({
  getCreationSequence,
  getSnapshot,
  getChanges,
  add,
  reconcile
}: Options) => {
  const { classifyMessage } = useUnreadEligibility(getCreationSequence)
  const pending = new Map<MessageId, number>()

  const receive = ({ id, sequence }: MessageReception) => {
    pending.set(id, sequence)
  }

  const unavailable = ({ id, sequence }: MessageReception) => {
    if (pending.get(id) !== sequence) return

    pending.delete(id)
    if (!getSnapshot().includes(sequence)) reconcile()
  }

  const remove = (id: MessageId) => {
    const wasPending = pending.delete(id)
    const buffered = getChanges()?.arrivals.delete(id)

    // 一覧に削除前の集計が含まれ得るため対象の新着があれば再照合
    if (wasPending || buffered) reconcile()
  }

  const accept = async (event: MessageArrival) => {
    const { message, sequence } = event
    if (pending.get(message.id) !== sequence) return

    if (getSnapshot().includes(sequence)) {
      pending.delete(message.id)

      return
    }

    const result = await classifyMessage(event)
    if (pending.get(message.id) !== sequence) return

    pending.delete(message.id)
    const snapshot = getSnapshot()
    if (snapshot.includes(sequence) || result.type === 'ignore') return
    if (result.type === 'reconcile') return reconcile(result.reason)

    const arrival = { message, noticeable: result.noticeable, sequence }
    getChanges()?.arrivals.set(message.id, arrival)

    const effect = snapshot.classify(arrival)
    if (effect === 'add') add(arrival)
    if (effect === 'reconcile') reconcile()
  }

  messageMitt.on('messageCreated', receive)
  messageMitt.on('messageUnavailable', unavailable)
  messageMitt.on('deleteMessage', remove)
  messageMitt.on('addMessage', accept)

  const clear = () => pending.clear()

  onScopeDispose(() => {
    clear()
    messageMitt.off('messageCreated', receive)
    messageMitt.off('messageUnavailable', unavailable)
    messageMitt.off('deleteMessage', remove)
    messageMitt.off('addMessage', accept)
  })

  return { clear }
}
