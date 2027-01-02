import { ChannelSubscribeLevel } from '@traptitech/traq'

import type { WatchSource } from 'vue'
import { computed, toValue, watch } from 'vue'

import { useSubscriptionStore } from '/@/store/domain/subscription'
import type { ChannelId } from '/@/types/entity-ids'

/**
 * 表示中のチャンネルの通知レベルを取得・変更
 *
 * チャンネルを切り替えると移動元の保存待ちの変更を送信
 */
const useChannelSubscriptionState = (channelId: WatchSource<ChannelId>) => {
  const {
    getSubscriptionLevel,
    changeSubscriptionLevel: setSubscriptionLevel,
    flushSubscription
  } = useSubscriptionStore()

  const currentChannelSubscription = computed(() =>
    getSubscriptionLevel(toValue(channelId))
  )

  const changeSubscriptionLevel = (level: ChannelSubscribeLevel) =>
    setSubscriptionLevel(toValue(channelId), level)

  const changeToNextSubscriptionLevel = () => {
    const level = currentChannelSubscription.value

    if (level === ChannelSubscribeLevel.notified) {
      return changeSubscriptionLevel(ChannelSubscribeLevel.none)
    }

    return changeSubscriptionLevel(
      level === ChannelSubscribeLevel.subscribed
        ? ChannelSubscribeLevel.notified
        : ChannelSubscribeLevel.subscribed
    )
  }

  watch(channelId, (_, previous) => flushSubscription(previous))

  return {
    currentChannelSubscription,
    changeSubscriptionLevel,
    changeToNextSubscriptionLevel
  }
}

export default useChannelSubscriptionState
