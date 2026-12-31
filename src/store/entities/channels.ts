import type { Channel, DMChannel } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { arrayToMap } from '/@/lib/basic/map'
import { channelIdToPathString } from '/@/lib/channel'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import type { ChannelId, DMChannelId, UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'
import { isThreadChannel, useThreadsStore } from './threads'

const getChannel = createSingleflight(apis.getChannel.bind(apis))
const getChannelsIncludingDM = createSingleflight(() =>
  apis.getChannels(undefined, true)
)
const getUserDMChannel = createSingleflight(apis.getUserDMChannel.bind(apis))

const useChannelsStorePinia = defineStore('entities/channels', () => {
  const channelsMap = ref(new Map<ChannelId, Channel>())
  const dmChannelsMap = ref(new Map<DMChannelId, DMChannel>())
  const bothChannelsMapFetched = ref(false)
  const bothChannelsMapInitialFetchPromise = useTrueChangedPromise(
    bothChannelsMapFetched
  )

  const userIdToDmChannelIdMap = computed(
    () => new Map([...dmChannelsMap.value.values()].map(c => [c.userId, c.id]))
  )

  const setChannel = (channel: Channel) => {
    channelsMap.value.set(channel.id, channel)
  }
  const deleteChannel = (channelId: ChannelId) => {
    channelsMap.value.delete(channelId)
    dmChannelsMap.value.delete(channelId)
    entityMitt.emit('deleteChannel')
  }

  const fetchUserDMChannel = async (userId: UserId) => {
    const [{ data: dmChannel }, shared] = await getUserDMChannel(userId)
    if (!shared) {
      dmChannelsMap.value.set(dmChannel.id, dmChannel)
    }
    return dmChannel.id
  }

  const fetchChannels = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}) => {
    if (!ignoreCache && bothChannelsMapFetched.value) {
      return [channelsMap.value, dmChannelsMap.value]
    }

    const [{ data: channels }, shared] = await getChannelsIncludingDM()
    const newChannelsMap = arrayToMap(channels.public, 'id')
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- includeDM=trueなので
    const newDmChannelsMap = arrayToMap(channels.dm!, 'id')
    if (!shared) {
      channelsMap.value = newChannelsMap
      dmChannelsMap.value = newDmChannelsMap
      bothChannelsMapFetched.value = true
      entityMitt.emit('setChannels')
    }
    return [channelsMap, dmChannelsMap]
  }

  const addChannel = async ({
    channelId,
    dmUserId
  }: {
    channelId: ChannelId | DMChannelId
    dmUserId?: UserId
  }) => {
    if (
      channelsMap.value.has(channelId) ||
      dmChannelsMap.value.has(channelId)
    ) {
      return
    }

    // DMのとき
    if (dmUserId) {
      dmChannelsMap.value.set(channelId, { id: channelId, userId: dmUserId })
      return
    }

    const [{ data: channel }, shared] = await getChannel(channelId)
    if (shared) return

    // ルート直下でないチャンネル
    if (channel.parentId) {
      // 親チャンネルの`children`が不整合になるので再取得
      const { data: parentChannel } = await apis.getChannel(channel.parentId)
      // 注:下のsetChannelとの間にawaitがないようにする
      setChannel(parentChannel)
    }

    setChannel(channel)

    entityMitt.emit('addChannel', channel)
  }
  const updateChannel = async ({
    channelId,
    dmUserId
  }: {
    channelId: ChannelId | DMChannelId
    dmUserId?: UserId
  }) => {
    const old = channelsMap.value.get(channelId)
    // DMのときは変化しないはずなので未登録の場合のみ追加する
    if (dmUserId) {
      if (old) return
      await addChannel({ channelId, dmUserId })
      return
    }

    const threadsStore = useThreadsStore()
    if (threadsStore.threadsMap.value.has(channelId)) {
      await threadsStore.updateThread(channelId)
      return
    }

    const [{ data: channel }, shared] = await getChannel(channelId)
    if (shared) return

    if (isThreadChannel(channel)) return

    // スレッドではないことを確認してから追加として処理する
    if (!old) {
      await addChannel({ channelId, dmUserId })
      return
    }

    const oldPath = channelIdToPathString(channelId, channelsMap.value)

    // 親チャンネルが変わったときは`children`が不整合にならないように親チャンネルの情報を更新する
    if (old.parentId !== channel.parentId) {
      const oldParentRes = old.parentId
        ? await getChannel(old.parentId)
        : undefined
      const newParentRes = channel.parentId
        ? await getChannel(channel.parentId)
        : undefined

      // 注:下のsetChannelとの間にawaitがないようにする
      if (oldParentRes) {
        setChannel(oldParentRes[0].data)
      }
      if (newParentRes) {
        setChannel(newParentRes[0].data)
      }
    }

    setChannel(channel)

    entityMitt.emit('updateChannel', {
      oldChannel: old,
      newChannel: channel,
      oldPath
    })
  }

  wsListener.on('CHANNEL_CREATED', ({ id, dm_user_id }) => {
    addChannel({ channelId: id, dmUserId: dm_user_id })
  })
  wsListener.on('CHANNEL_UPDATED', ({ id, dm_user_id }) => {
    void updateChannel({ channelId: id, dmUserId: dm_user_id }).catch(
      () => undefined
    )
  })
  wsListener.on('CHANNEL_DELETED', ({ id }) => {
    deleteChannel(id)
  })
  wsListener.on('reconnect', () => {
    fetchChannels({ ignoreCache: true })
  })

  return {
    channelsMap,
    dmChannelsMap,
    userIdToDmChannelIdMap,
    bothChannelsMapFetched,
    bothChannelsMapInitialFetchPromise,
    addChannel,
    fetchUserDMChannel,
    fetchChannels
  }
})

export const useChannelsStore = convertToRefsStore(useChannelsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useChannelsStorePinia, import.meta.hot)
  )
}
