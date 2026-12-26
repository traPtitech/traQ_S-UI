import type {
  Channel,
  QallRoomStateChangedEventRoomStatesInner,
  QallRoomWithParticipants,
  User
} from '@traptitech/traq'

import { computed, ref, shallowRef } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { isSoundboardIdentity } from '/@/lib/qall/identity'
import { wsListener } from '/@/lib/websocket'

import { useChannelsStore } from '../entities/channels'
import { useUsersStore } from '../entities/users'
import { convertToRefsStore } from '../utils/convertToRefsStore'

type Participant = {
  identity: string
  user: User
  joinedAt: string
  canPublish: boolean
  attributes: { [key: string]: string }
}
type Room = {
  channel: Channel
  participants: Participant[]
  isWebinar: boolean
}
type Rooms = Room[]

/** 同じrevisionの間に重ねて呼ぶと、1回の取得を使い回す */
const getRooms = createSingleflight((_revision: number) => apis.getRooms())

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
              identity: p.identity ?? '',
              joinedAt: p.joinedAt,
              user: p.identity && usersMap.value.get(p.identity.slice(0, -37)),
              canPublish: p.canPublish,
              attributes: p.attributes
            }))
            .filter((p): p is Participant => !!p.user) ?? [],
        isWebinar: room.isWebinar
      }))
      .filter((room): room is Room => !!room.channel && !room.channel.archived)
  )

  /** 一覧の更新か再接続のたびに増やす。それより前に始めた取得の結果は古い */
  let revision = 0

  const fetchRooms = async ({
    ignoreCache = false
  }: { ignoreCache?: boolean } = {}): Promise<Rooms> => {
    if (roomsFetched.value && !ignoreCache) {
      return rooms.value
    }

    const revisionBeforeFetch = revision
    const [{ data }, shared] = await getRooms(revisionBeforeFetch)
    if (!shared && revision === revisionBeforeFetch) {
      roomStates.value = data ?? []
      roomsFetched.value = true
    }
    return rooms.value
  }

  wsListener.on('QALL_ROOM_STATE_CHANGED', ({ roomStates: states }) => {
    revision++
    roomStates.value = states ?? []
    roomsFetched.value = true
  })

  wsListener.on('reconnect', () => {
    revision++
    fetchRooms({ ignoreCache: true })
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
