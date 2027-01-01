import { ChannelSubscribeLevel } from '@traptitech/traq'

import { computed } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { useChannelsStore } from '/@/store/entities/channels'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId } from '/@/types/entity-ids'

import { useChannelSubscriptions } from './useChannelSubscriptions'

const useSubscriptionStorePinia = defineStore('domain/subscription', () => {
  const channelsStore = useChannelsStore()
  const subscriptions = useChannelSubscriptions()
  const { subscriptionMap, getSubscriptionLevel } = subscriptions

  const subscribedChannels = computed(
    () =>
      new Set(
        [...subscriptionMap.value.entries()]
          .filter(
            ([id, level]) =>
              channelsStore.channelsMap.value.has(id) &&
              level !== ChannelSubscribeLevel.none
          )
          .map(([id]) => id)
      )
  )

  const isChannelSubscribed = (channelId: ChannelId) =>
    getSubscriptionLevel(channelId) !== ChannelSubscribeLevel.none

  return { ...subscriptions, subscribedChannels, isChannelSubscribed }
})

export const useSubscriptionStore = convertToRefsStore(
  useSubscriptionStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useSubscriptionStorePinia, import.meta.hot)
  )
}
