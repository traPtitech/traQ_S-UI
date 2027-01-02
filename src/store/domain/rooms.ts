import type {
  QallRoomStateChangedEventRoomStatesInner,
  QallRoomWithParticipants,
  User
} from '@traptitech/traq'

import { computed, ref, shallowRef } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'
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
  type RoomStates =
    QallRoomStateChangedEventRoomStatesInner[] | QallRoomWithParticipants[]

  const roomStates = shallowRef<RoomStates>([])
  const roomsFetched = ref(false)

  const { channelsMap } = useChannelsStore()
  const { usersMap } = useUsersStore()

  const rooms = computed<Rooms>(() =>
    roomStates.value
      // 効果音だけが残っている通話は、もう誰もいない
      .filter(room =>
        room.participants?.some(p => !isSoundboardIdentity(p.identity ?? ''))
      )
      .map(room => ({
        channel: channelsMap.value.get(room.roomId),
        participants:
          room.participants
            ?.map(p => ({
              joinedAt: p.joinedAt,
              user:
                p.identity &&
                usersMap.value.get(userIdFromIdentity(p.identity)),
              canPublish: p.canPublish,
              attributes: p.attributes
            }))
            .filter((p): p is Participant => !!p.user) ?? [],
        isWebinar: room.isWebinar
      }))
      .filter((room): room is Room => !!room.channel && !room.channel.archived)
  )

  const fetchRooms = useSyncedSnapshot<RoomStates>({
    fetched: roomsFetched,
    load: async () => (await apis.getRooms()).data ?? [],
    apply: data => {
      roomStates.value = data
    },
    clear: () => {
      roomStates.value = []
    },
    changes: ['QALL_ROOM_STATE_CHANGED']
  })

  wsListener.on('QALL_ROOM_STATE_CHANGED', ({ roomStates: states }) => {
    roomStates.value = states ?? []
  })

  return {
    rooms,
    fetchRooms
  }
})

export const useRoomsStore = convertToRefsStore(useRoomsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRoomsStorePinia, import.meta.hot))
}
