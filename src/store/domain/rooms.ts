import type {
  QallRoomStateChangedEventRoomStatesInner,
  QallRoomWithParticipants,
  User
} from '@traptitech/traq'

import { readonly, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { wsListener } from '/@/lib/websocket'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'

import { useChannelsStore } from '../entities/channels'
import { useUsersStore } from '../entities/users'
import { convertToRefsStore } from '../utils/convertToRefsStore'

type Participant = {
  user: User
  joinedAt: string
  canPublish: boolean
  attributes: { [key: string]: string }
}
type Room = {
  channel: NormalizedChannel
  participants: Participant[]
  isWebinar: boolean
}
type Rooms = Room[]

const useRoomsStorePinia = defineStore('domain/rooms', () => {
  const rooms = ref<Rooms>([])
  const roomsFetched = ref(false)

  const { channelsMap, bothChannelsMapInitialFetchPromise } = useChannelsStore()
  const { usersMap, usersMapInitialFetchPromise } = useUsersStore()

  const purifyRoomData = async (
    data:
      QallRoomStateChangedEventRoomStatesInner[] | QallRoomWithParticipants[]
  ): Promise<Rooms> => {
    if (!data) return []
    await Promise.all([
      bothChannelsMapInitialFetchPromise,
      usersMapInitialFetchPromise
    ])
    return data
      .filter(room => room.participants && room.participants.length > 0)
      .map(room => {
        return {
          channel: channelsMap.value.get(room.roomId),
          participants:
            room.participants
              ?.map(p => ({
                joinedAt: p.joinedAt,
                user:
                  p.identity && usersMap.value.get(p.identity.slice(0, -37)),
                canPublish: p.canPublish,
                attributes: p.attributes
              }))
              .filter((p): p is Participant => !!p.user) ?? [],
          isWebinar: room.isWebinar
        }
      })
      .filter((room): room is Room => {
        if (!room.channel) return false
        return !room.channel.archived
      })
  }

  let revision = 0
  const fetchRooms = useSyncedSnapshot({
    fetched: roomsFetched,
    load: async () => purifyRoomData((await apis.getRooms()).data),
    apply: data => {
      rooms.value = data
    },
    clear: () => {
      revision++
      rooms.value = []
    },
    changes: ['QALL_ROOM_STATE_CHANGED']
  })

  wsListener.on('QALL_ROOM_STATE_CHANGED', async ({ roomStates }) => {
    const current = ++revision
    const next = await purifyRoomData(roomStates)
    if (current === revision) rooms.value = next
  })

  return {
    rooms: readonly(rooms),
    fetchRooms
  }
})

export const useRoomsStore = convertToRefsStore(useRoomsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRoomsStorePinia, import.meta.hot))
}
