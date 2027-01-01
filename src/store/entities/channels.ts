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
import { isThreadChannel, useThreadsStore } from './threads'

// TODO: traPtitech/traQ#3802 のデプロイと @traptitech/traq の型更新後に normalizeChannel と NormalizedChannel を削除する
const normalizeChannel = (channel: Channel): NormalizedChannel => ({
  ...channel,
  parentId: channel.parentId ?? rootChannelId
})

const fetchChannel = async (id: ChannelId) => {
  const { data } = await apis.getChannel(id)
  return normalizeChannel(data)
}

const getChannel = createSingleflight(fetchChannel)

const getParentChannel = async (parentId: ChannelId) => {
  if (parentId === rootChannelId) return

  // 親自身の CHANNEL_UPDATED が shared 扱いで破棄されるのを防ぐ
  return fetchChannel(parentId)
}

const wouldCreateCycle = (
  channel: NormalizedChannel,
  parent: NormalizedChannel | undefined,
  channels: ReadonlyMap<ChannelId, NormalizedChannel>
) => {
  const visited = new Set([channel.id])
  let ancestor = channels.get(channel.parentId) ?? parent

  while (ancestor) {
    if (visited.has(ancestor.id)) return true

    visited.add(ancestor.id)
    ancestor = channels.get(ancestor.parentId)
  }

  return false
}

const getChannelsIncludingDM = createSingleflight(() =>
  apis.getChannels(undefined, true)
)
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

  const refreshParentChildren = (parent: NormalizedChannel | undefined) => {
    if (!parent) return

    // 再取得中に親自身の更新が届くことがあるため、子一覧だけを同期する
    const current = channelsMap.value.get(parent.id)
    if (current) {
      current.children = parent.children
    } else {
      setChannel(parent)
    }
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

    if (isThreadChannel(channel)) return

    const parent = await getParentChannel(channel.parentId)

    // 親の children と子チャンネルを同時に反映する
    refreshParentChildren(parent)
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
    const channels = channelsMap.value
    const old = channels.get(channelId)

    if (!dmUserId && !old) {
      const threadsStore = useThreadsStore()

      if (threadsStore.threadsMap.value.has(channelId)) {
        await threadsStore.updateThread(channelId)
        return
      }
    }

    // 元々存在していなかったものが来たら追加として処理する
    if (!old) {
      await addChannel({ channelId, dmUserId })
      return
    }

    // DMのときは変化しないはずなので処理しない
    if (dmUserId) return

    const oldPath = channelIdToPathString(channelId, channels)

    const [channel, shared] = await getChannel(channelId)
    if (shared) return

    const moved =
      channels === channelsMap.value && old.parentId !== channel.parentId
    const oldParent = moved ? await getParentChannel(old.parentId) : undefined
    const newParent = moved
      ? await getParentChannel(channel.parentId)
      : undefined

    // 一覧の再取得後に、それ以前の個別レスポンスを反映すると移動が巻き戻る
    if (channels === channelsMap.value) {
      if (moved && wouldCreateCycle(channel, newParent, channels)) {
        // 親子を入れ替える移動が逆順に完了した場合は、整合した一覧で置き換える
        await fetchChannels({ ignoreCache: true })
      } else {
        refreshParentChildren(oldParent)
        refreshParentChildren(newParent)
        setChannel(channel)
      }
    }

    const newChannel = channelsMap.value.get(channelId)
    if (!newChannel) return

    entityMitt.emit('updateChannel', {
      oldChannel: old,
      newChannel,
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
