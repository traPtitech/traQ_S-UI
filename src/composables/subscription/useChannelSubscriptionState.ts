import { ChannelSubscribeLevel } from '@traptitech/traq'

import type { ComputedRef, WatchSource } from 'vue'
import { computed, toValue, watch } from 'vue'

import { useDebounceFn, useEventListener } from '@vueuse/core'

import apis from '/@/lib/apis'
import createBeaconDispatcher from '/@/lib/beacon'
import { IterableCache } from '/@/lib/cache'
import flushableDebounce from '/@/lib/flushableDebounce'
import createOptimisticUpdater from '/@/lib/optimisticUpdate'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import type { ChannelId } from '/@/types/entity-ids'
import type { Invocable } from '/@/types/utility'

type ChannelSubscriptionState = {
  currentChannelSubscription: ComputedRef<ChannelSubscribeLevel>
  changeSubscriptionLevel: (level: ChannelSubscribeLevel) => Promise<void>
  changeToNextSubscriptionLevel: () => void
  flush: Invocable
  fastFlush: Invocable
}

export const CACHE_EXPIRE_TIME = 60 * 1000
export const FLUSH_DELAY = 5 * 1000

const factory = (
  channelId: ChannelId,
  onDispose: () => void
): ChannelSubscriptionState => {
  const { getSubscriptionLevel, changeSubscriptionLevel: changeLevel } =
    useSubscriptionStore()

  const currentChannelSubscription = computed(() =>
    getSubscriptionLevel(channelId)
  )

  let fastFlush = () => Promise.resolve()

  const applyChannelSubscribeLevel = flushableDebounce(
    FLUSH_DELAY,
    async (level: ChannelSubscribeLevel): Promise<void> => {
      try {
        await apis.setChannelSubscribeLevel(channelId, { level })
      } catch {
        setChannelSubscribeLevel.rollback()
      }
    }
  )

  const setChannelSubscribeLevel = createOptimisticUpdater({
    getState: () => currentChannelSubscription.value,
    setState: level => changeLevel(channelId, level),
    execute: applyChannelSubscribeLevel
  })

  const changeSubscriptionLevel = async (level: ChannelSubscribeLevel) => {
    if (!channelId) return
    setChannelSubscribeLevel(level)

    // NOTE: 非同期処理はページのリロード等によって中断される場合があるので flush は同期的に行う必要がある
    const dispatch = await createBeaconDispatcher(
      apis.setChannelSubscribeLevel.bind(apis),
      channelId,
      { level }
    )

    fastFlush = () => {
      applyChannelSubscribeLevel.cancel()
      return dispatch().catch(setChannelSubscribeLevel.rollback)
    }
  }

  const changeToNextSubscriptionLevel = () => {
    const level =
      currentChannelSubscription.value === ChannelSubscribeLevel.notified
        ? ChannelSubscribeLevel.none
        : currentChannelSubscription.value === ChannelSubscribeLevel.subscribed
          ? ChannelSubscribeLevel.notified
          : ChannelSubscribeLevel.subscribed

    changeSubscriptionLevel(level)
  }

  return {
    currentChannelSubscription,
    changeSubscriptionLevel,
    changeToNextSubscriptionLevel,

    // 購読設定の保存が完了してからキャッシュの削除を予約する。
    flush: () => applyChannelSubscribeLevel.flush()?.finally(onDispose),
    fastFlush: () => fastFlush().finally(onDispose)
  }
}

const useChannelSubscriptionState = (channelIdRef: WatchSource<ChannelId>) => {
  const cache = new IterableCache<ChannelId, ChannelSubscriptionState>(
    channelId => {
      const expire = useDebounceFn(
        () => cache.delete(channelId),
        CACHE_EXPIRE_TIME
      )

      return factory(channelId, () => {
        void expire()
      })
    }
  )

  const currentState = computed(() => cache.getOrCreate(toValue(channelIdRef)))

  const currentChannelSubscription = computed(
    () => currentState.value.currentChannelSubscription.value
  )

  const changeSubscriptionLevel = (level: ChannelSubscribeLevel) =>
    currentState.value.changeSubscriptionLevel(level)

  const changeToNextSubscriptionLevel = () =>
    currentState.value.changeToNextSubscriptionLevel()

  const flushAll = () => cache.forEach(state => state.flush())
  const fastFlushAll = () => cache.forEach(state => state.fastFlush())

  watch(channelIdRef, (_newId, prevId) => cache.get(prevId)?.flush())

  useEventListener(document, 'visibilitychange', () => {
    if (document.hidden) flushAll()
  })

  useEventListener('blur', flushAll)
  useEventListener(['pagehide', 'beforeunload'], fastFlushAll)

  return {
    currentChannelSubscription,
    changeSubscriptionLevel,
    changeToNextSubscriptionLevel
  }
}

export default useChannelSubscriptionState
