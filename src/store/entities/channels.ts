import type { Channel, DMChannel } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { arrayToMap } from '/@/lib/basic/map'
import { channelIdToPathString } from '/@/lib/channel'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { rootChannelId } from '/@/lib/channelTree'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import type { ChannelId, DMChannelId, UserId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'

const normalizeChannel = (channel: Channel): NormalizedChannel => ({
  ...channel,
  parentId: channel.parentId ?? rootChannelId
})

const getChannel = createSingleflight(async (id: ChannelId) => {
  const { data } = await apis.getChannel(id)
  return normalizeChannel(data)
})

const getParentChannel = async (parentId: ChannelId) => {
  if (parentId === rootChannelId) return

  const [parent] = await getChannel(parentId)
  return parent
}

const getChannels = createSingleflight(apis.getChannels.bind(apis))
const getUserDMChannel = createSingleflight(apis.getUserDMChannel.bind(apis))

const useChannelsStorePinia = defineStore('entities/channels', () => {
  const channelsMap = ref(new Map<ChannelId, NormalizedChannel>())
  const dmChannelsMap = ref(new Map<DMChannelId, DMChannel>())
  const bothChannelsMapFetched = ref(false)
  const bothChannelsMapInitialFetchPromise = useTrueChangedPromise(
    bothChannelsMapFetched
  )

  const userIdToDmChannelIdMap = computed(
    () => new Map([...dmChannelsMap.value.values()].map(c => [c.userId, c.id]))
  )

  const setChannel = (channel: NormalizedChannel) => {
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

    const [{ data: channels }, shared] = await getChannels(true)

    if (!shared) {
      channelsMap.value = arrayToMap(
        channels.public.map(normalizeChannel),
        'id'
      )
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- includeDM=trueなので
      dmChannelsMap.value = arrayToMap(channels.dm!, 'id')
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

    const [channel, shared] = await getChannel(channelId)
    if (shared) return

    const parent = await getParentChannel(channel.parentId)

    // 親の children と子チャンネルを同時に反映する
    if (parent) setChannel(parent)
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
    // 元々存在していなかったものが来たら追加として処理する
    if (!old) {
      await addChannel({ channelId, dmUserId })
      return
    }

    // DMのときは変化しないはずなので処理しない
    if (dmUserId) return

    const oldPath = channelIdToPathString(channelId, channelsMap.value)

    const [channel, shared] = await getChannel(channelId)
    if (shared) return

    // 親チャンネルが変わったときは`children`が不整合にならないように親チャンネルの情報を更新する
    if (old.parentId !== channel.parentId) {
      const oldParent = await getParentChannel(old.parentId)
      const newParent = await getParentChannel(channel.parentId)

      if (oldParent) setChannel(oldParent)
      if (newParent) setChannel(newParent)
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
    updateChannel({ channelId: id, dmUserId: dm_user_id })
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
