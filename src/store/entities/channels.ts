import type { DMChannel } from '@traptitech/traq'

import { computed, onScopeDispose, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createKeyedRequests } from '/@/lib/basic/keyedRequests'
import { arrayToMap } from '/@/lib/basic/map'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { measureStartup } from '/@/lib/startup'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { ChannelId, DMChannelId, UserId } from '/@/types/entity-ids'

import { mergeChannels } from './channelHierarchy'
import { createChannelUpdates } from './channelUpdates'
import { entityMitt } from './mitt'

const useChannelsStorePinia = defineStore('entities/channels', () => {
  const channelsMap = ref(new Map<ChannelId, NormalizedChannel>())
  const dmChannelsMap = ref(new Map<DMChannelId, DMChannel>())

  const userIdToDmChannelIdMap = computed(
    () => new Map([...dmChannelsMap.value.values()].map(c => [c.userId, c.id]))
  )

  const dmRequests = createKeyedRequests({
    load: async (id: UserId) => (await apis.getUserDMChannel(id)).data,
    onSuccess: dm => setDM(dm)
  })

  const setDM = (channel: DMChannel) => {
    channelsResource.buffer?.dms.set(channel.id, channel)
    dmChannelsMap.value.set(channel.id, channel)
  }

  const setChannel = (channel: NormalizedChannel, source: ChannelId) => {
    const map = channelsMap.value
    const current = map.get(channel.id)

    // 同時に移動した兄弟の更新を保つため親子関係は子の parentId を基準に反映
    if (current?.parentId !== channel.parentId) {
      const previous = current && map.get(current.parentId)
      if (previous) {
        previous.children = previous.children.filter(id => id !== channel.id)
      }
      const parent = map.get(channel.parentId)
      if (parent && !parent.children.includes(channel.id)) {
        parent.children.push(channel.id)
      }
    }

    const children =
      current?.children ??
      [...map.values()]
        .filter(child => child.parentId === channel.id)
        .map(child => child.id)
    const next = { ...channel, children }
    const buffer = channelsResource.buffer
    if (buffer && !buffer.earlier.includes(source)) {
      buffer.channels.set(channel.id, next)
    }
    map.set(channel.id, next)
  }

  const deleteChannel = (channelId: ChannelId) => {
    updates.remove(channelId)

    channelsResource.buffer?.channels.set(channelId, undefined)
    channelsResource.buffer?.dms.set(channelId, undefined)
    const channel = channelsMap.value.get(channelId)
    const parent = channel && channelsMap.value.get(channel.parentId)

    if (parent) {
      parent.children = parent.children.filter(id => id !== channelId)
    }

    channelsMap.value.delete(channelId)
    dmChannelsMap.value.delete(channelId)
    entityMitt.emit('deleteChannel')
    entityMitt.emit('setChannels')
  }

  const fetchUserDMChannel = async (userId: UserId) => {
    const dm = await dmRequests.get(userId)
    if (!dm) throw new DOMException('Session changed', 'AbortError')

    return dm.id
  }

  const updates = createChannelUpdates({
    channels: () => channelsMap.value,
    setChannel,
    reload: () => channelsResource.refreshAfterChange()
  })

  const cancelRequests = () => {
    dmRequests.clear()
    updates.clear()
  }

  onScopeDispose(cancelRequests)

  const channelsResource = useResource({
    createBuffer: () => ({
      earlier: updates.capturePending(),
      channels: new Map<ChannelId, NormalizedChannel | undefined>(),
      dms: new Map<DMChannelId, DMChannel | undefined>()
    }),
    load: async () => (await apis.getChannels(true)).data,
    apply: (data, { earlier, channels, dms }) => {
      const next = mergeChannels(data.public, channels)
      if (!next) {
        void channelsResource.refreshAfterChange()
        return
      }

      const nextDM = arrayToMap(data.dm ?? [], 'id')

      for (const [id, channel] of dms) {
        if (channel) nextDM.set(id, channel)
        else nextDM.delete(id)
      }

      channelsMap.value = next
      dmChannelsMap.value = nextDM
      entityMitt.emit('setChannels')
      earlier.supersede()
      measureStartup('channels')
    },
    clear: () => {
      cancelRequests()
      channelsMap.value = new Map()
      dmChannelsMap.value = new Map()
      entityMitt.emit('setChannels')
    }
  })

  const waitForChannelUpdates = async () => {
    // 一覧の取得中に届いた作成通知と個別取得中に始まった再同期を順に待つ
    await channelsResource.waitForCurrentSync().catch(() => undefined)
    await updates.waitForPending()
    await channelsResource.waitForCurrentSync().catch(() => undefined)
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

    if (dmUserId) {
      setDM({ id: channelId, userId: dmUserId })
      return
    }

    await updates.add(channelId)
  }

  wsListener.on('CHANNEL_CREATED', ({ id, dm_user_id: dmUserId }) => {
    // eslint-disable-next-line no-console
    void addChannel({ channelId: id, dmUserId }).catch(console.error)
  })
  wsListener.on('CHANNEL_UPDATED', ({ id, dm_user_id: dmUserId }) => {
    if (dmUserId) {
      setDM({ id, userId: dmUserId })
      return
    }

    // eslint-disable-next-line no-console
    void updates.update(id).catch(console.error)
  })
  wsListener.on('CHANNEL_DELETED', ({ id }) => {
    deleteChannel(id)
  })

  return {
    channelsMap,
    dmChannelsMap,
    userIdToDmChannelIdMap,
    channelsAvailable: channelsResource.available,
    waitForChannels: channelsResource.waitForAvailable,
    waitForChannelSync: channelsResource.waitForCurrentSync,
    isChannelUpdating: updates.isUpdating,
    waitForChannelUpdates,
    addChannel,
    fetchUserDMChannel,
    ensureChannels: channelsResource.ensure,
    refreshChannels: channelsResource.refresh
  }
})

export const useChannelsStore = convertToRefsStore(useChannelsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useChannelsStorePinia, import.meta.hot)
  )
}
