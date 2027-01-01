import { ChannelSubscribeLevel } from '@traptitech/traq'

import { onScopeDispose } from 'vue'

import { createEventHook, useEventListener } from '@vueuse/core'

import apis from '/@/lib/apis'
import createBeaconDispatcher from '/@/lib/beacon'
import { useResource } from '/@/store/utils/resource/useResource'
import { useOptimisticMap } from '/@/store/utils/useOptimisticMap'
import type { ChannelId } from '/@/types/entity-ids'

const FLUSH_DELAY = 5000

/**
 * チャンネルごとに通知レベルの変更をまとめて保存
 *
 * ヘッダーと設定画面で保存待ちの変更を共有
 * `changeSubscriptionLevel` の Promise は離脱時の送信準備が終わると解決
 * 保存を早める場合は `flushSubscription` を呼ぶ
 */
export const useChannelSubscriptions = () => {
  const settled = createEventHook<ChannelId>()
  const scheduled = new Map<
    ChannelId,
    { cancel: () => void; flush: (leaving?: boolean) => Promise<void> }
  >()
  const levels = useOptimisticMap<ChannelId, ChannelSubscribeLevel>({
    onSaved: (id, level) => {
      subscriptions.buffer?.set(id, level)
    },
    onSettled: id => void settled.trigger(id)
  })

  const clear = () => {
    for (const save of scheduled.values()) save.cancel()

    scheduled.clear()
    levels.clear()
  }

  onScopeDispose(clear)

  const subscriptions = useResource({
    load: async () => (await apis.getMyChannelSubscriptions()).data,
    refreshOn: ['CHANNEL_SUBSCRIBERS_CHANGED'],
    createBuffer: () => new Map<ChannelId, ChannelSubscribeLevel>(),
    apply: (data, saved) => {
      const next = new Map(data.map(s => [s.channelId, s.level]))

      for (const [id, level] of saved) next.set(id, level)

      levels.replaceConfirmed(next)
    },
    clear
  })

  const getSubscriptionLevel = (id: ChannelId) =>
    levels.get(id) ?? ChannelSubscribeLevel.none

  const changeSubscriptionLevel = async (
    id: ChannelId,
    level: ChannelSubscribeLevel
  ) => {
    if (!id) return

    scheduled.get(id)?.cancel()
    levels.update(id, level)

    let dispatch: (() => Promise<void>) | undefined
    const cancel = () => clearTimeout(timer)
    const send = async () => {
      scheduled.delete(id)
      if (dispatch) return dispatch()

      await apis.setChannelSubscribeLevel(id, { level })
    }

    const flush = (leaving = false) => {
      cancel()
      if (!leaving) return levels.commit(id, send)

      // 離脱時は先行リクエストの完了前にページが破棄されるため最新の変更を先に送信
      const sent = send()
      void sent.catch(() => undefined)
      return levels.commit(id, () => sent)
    }

    const timer = setTimeout(flush, FLUSH_DELAY)
    scheduled.set(id, { cancel, flush })

    try {
      dispatch = await createBeaconDispatcher(
        apis.setChannelSubscribeLevel.bind(apis),
        id,
        { level }
      )
    } catch {
      // Beacon の準備に失敗した場合は通常の API で保存
    }
  }

  const flushSubscription = (id: ChannelId) => scheduled.get(id)?.flush()

  const flushAll = (leaving: boolean) => {
    for (const save of scheduled.values()) {
      void save.flush(leaving)
    }
  }

  useEventListener(document, 'visibilitychange', () => {
    if (document.hidden) flushAll(false)
  })
  useEventListener('blur', () => flushAll(false))
  useEventListener(['pagehide', 'beforeunload'], () => flushAll(true))

  return {
    subscriptionMap: levels.values,
    isSubscriptionPending: levels.isPending,
    onSubscriptionSettled: settled.on,
    getSubscriptionLevel,
    changeSubscriptionLevel,
    flushSubscription,
    waitForSubscriptions: subscriptions.waitForCurrentSync,
    ensureSubscriptions: subscriptions.ensure,
    refreshSubscriptions: subscriptions.refresh
  }
}
