import type {
  QallRoomStateChangedEventRoomStatesInner,
  QallRoomWithParticipants,
  User
} from '@traptitech/traq'

import { computed, shallowRef } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { wsListener } from '/@/lib/websocket'
import { useResource } from '/@/store/utils/resource/useResource'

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
  const { channelsMap } = useChannelsStore()
  const { usersMap } = useUsersStore()
  const rawRooms = shallowRef<
    QallRoomStateChangedEventRoomStatesInner[] | QallRoomWithParticipants[]
  >([])

  // チャンネルや参加者の取得が遅れても表示に反映できるように computed で参照
  const rooms = computed<Rooms>(() => {
    const data = rawRooms.value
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
  })

  const roomsResource = useResource<typeof rawRooms.value>({
    load: async () => (await apis.getRooms()).data,
    apply: data => {
      rawRooms.value = data ?? []
    },
    clear: () => {
      rawRooms.value = []
    }
  })

  wsListener.on('QALL_ROOM_STATE_CHANGED', ({ roomStates }) => {
    roomsResource.replace(roomStates)
  })

  return {
    rooms,
    ensureRooms: roomsResource.ensure,
    refreshRooms: roomsResource.refresh
  }
})

export const useRoomsStore = convertToRefsStore(useRoomsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRoomsStorePinia, import.meta.hot))
}
