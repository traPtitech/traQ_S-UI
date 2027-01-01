import { ChannelSubscribeLevel } from '@traptitech/traq'

import { computed } from 'vue'

import { isDefined } from '/@/lib/basic/array'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'

const useChannelsWithNotification = () => {
  const {
    unreadChannelsMap,
    getSubscriptionLevel,
    getEffectiveSubscriptionLevel
  } = useSubscriptionStore()
  const { channelsMap, dmChannelsMap } = useChannelsStore()
  const { threadsMap } = useThreadsStore()
  const { starredChannelSet } = useStarredChannels()
  const { prioritizeStarredChannel, prioritizeNotifiedChannel } =
    useBrowserSettings()

  const resolveChannel = (id: string) => {
    const channel = channelsMap.value.get(id)
    if (channel) return channel
    const thread = threadsMap.value.get(id)
    if (thread && channelsMap.value.has(thread.parentId)) return thread
    return undefined
  }

  const hasHomeNotification = computed(() =>
    [...unreadChannelsMap.value.keys()].some(id => !!resolveChannel(id))
  )

  const sortedUnreadChannels = computed(() =>
    [...unreadChannelsMap.value.values()].sort((a, b) => {
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    })
  )

  const priority = (id: string, noticeable: boolean) => {
    if (!noticeable && prioritizeNotifiedChannel.value) {
      const level = threadsMap.value.has(id)
        ? getEffectiveSubscriptionLevel(id)
        : getSubscriptionLevel(id)
      if (level === ChannelSubscribeLevel.notified) return 2
    }
    return prioritizeStarredChannel.value && starredChannelSet.value.has(id)
      ? 1
      : 0
  }

  const channelsByNotice = (noticeable: boolean) =>
    computed(() =>
      sortedUnreadChannels.value
        .filter(unread => unread.noticeable === noticeable)
        .map(unread => resolveChannel(unread.channelId))
        .filter(isDefined)
        .sort((a, b) => priority(b.id, noticeable) - priority(a.id, noticeable))
    )

  const noticeableChannels = channelsByNotice(true)
  const unreadChannels = channelsByNotice(false)

  const dmChannelsWithNotification = computed(() =>
    sortedUnreadChannels.value
      .map(unread => dmChannelsMap.value.get(unread.channelId ?? ''))
      .filter(isDefined)
  )

  return {
    hasHomeNotification,
    noticeableChannels,
    unreadChannels,
    dmChannelsWithNotification
  }
}

export default useChannelsWithNotification
