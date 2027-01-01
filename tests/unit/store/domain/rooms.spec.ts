import type { User } from '@traptitech/traq'

import { ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import type { Emitter } from 'mitt'
import { type Pinia, createPinia } from 'pinia'

import type { NormalizedChannel } from '/@/lib/channelTree'
import { wsListener } from '/@/lib/websocket'
import { useRoomsStore } from '/@/store/domain/rooms'
import { useChannelsStore } from '/@/store/entities/channels'
import { useUsersStore } from '/@/store/entities/users'

const { mockGetRooms } = vi.hoisted(() => ({ mockGetRooms: vi.fn() }))

vi.mock('/@/lib/apis', () => ({ default: { getRooms: mockGetRooms } }))
vi.mock('/@/lib/websocket', async () => ({
  wsListener: (await import('mitt')).default()
}))
vi.mock('/@/store/entities/channels', () => ({ useChannelsStore: vi.fn() }))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: vi.fn() }))

const events = wsListener as typeof wsListener &
  Emitter<Record<string, unknown>>

const channelId = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3c'
const userId = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3d'
const identity = `${userId}_0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3e`

const roomState = {
  roomId: channelId,
  isWebinar: false,
  participants: [
    {
      identity,
      joinedAt: '2026-12-01T00:00:00Z',
      canPublish: true,
      attributes: {},
      name: userId
    }
  ]
}

describe('useRoomsStore', () => {
  const usersMap = ref(new Map<string, User>())

  // 前のテストのストアを使い回さないよう、毎回渡す
  let pinia: Pinia

  beforeEach(() => {
    events.all.clear()
    pinia = createPinia()
    usersMap.value = new Map()
    vi.mocked(useChannelsStore, { partial: true }).mockReturnValue({
      channelsMap: ref(
        new Map([
          [channelId, { id: channelId, archived: false } as NormalizedChannel]
        ])
      )
    })
    vi.mocked(useUsersStore, { partial: true }).mockReturnValue({ usersMap })
    mockGetRooms.mockReset()
  })

  it('shows rooms before the users are loaded and fills participants in later', async () => {
    mockGetRooms.mockResolvedValue({ data: [roomState] })
    const { rooms, fetchRooms } = useRoomsStore(pinia)

    await fetchRooms()
    expect(rooms.value).toHaveLength(1)
    expect(rooms.value[0]?.participants).toHaveLength(0)

    usersMap.value = new Map([[userId, { id: userId } as User]])
    expect(rooms.value[0]?.participants).toHaveLength(1)
  })

  it('does not show a call where only a sound effect is left', () => {
    const { rooms } = useRoomsStore(pinia)
    const update = (identities: string[]) =>
      events.emit('QALL_ROOM_STATE_CHANGED', {
        roomStates: [
          {
            ...roomState,
            participants: identities.map(id => ({
              ...roomState.participants[0],
              identity: id
            }))
          }
        ]
      })

    update([identity, 'soundboard-1'])
    expect(rooms.value).toHaveLength(1)
    update(['soundboard-1'])
    expect(rooms.value).toEqual([])
  })

  it('does not bring back the calls of a request older than a websocket update', async () => {
    const requests = [
      Promise.withResolvers<unknown>(),
      Promise.withResolvers<unknown>()
    ]
    requests.forEach(({ promise }) => mockGetRooms.mockReturnValueOnce(promise))
    const { rooms, fetchRooms } = useRoomsStore(pinia)

    const fetching = fetchRooms()
    events.emit('QALL_ROOM_STATE_CHANGED', { roomStates: [] })
    requests[0]?.resolve({ data: [roomState] })
    await flushPromises()
    expect(rooms.value).toEqual([])

    requests[1]?.resolve({ data: [] })
    await fetching
    expect(rooms.value).toEqual([])
  })

  it('drops a call that ended while disconnected', async () => {
    mockGetRooms
      .mockResolvedValueOnce({ data: [roomState] })
      .mockResolvedValueOnce({ data: [] })
    const { rooms, fetchRooms } = useRoomsStore(pinia)
    await fetchRooms()
    expect(rooms.value).toHaveLength(1)

    events.emit('ready', undefined)
    await flushPromises()
    expect(rooms.value).toEqual([])
  })

  it('shows the calls of the first request when the one after a reconnect fails', async () => {
    const first = Promise.withResolvers<unknown>()
    mockGetRooms
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('offline'))
    const { rooms, fetchRooms } = useRoomsStore(pinia)
    const fetching = fetchRooms()

    events.emit('ready', undefined)
    first.resolve({ data: [roomState] })
    await expect(fetching).rejects.toThrow('offline')

    expect(rooms.value).toHaveLength(1)
  })

  it('does not keep the calls after the user has changed', async () => {
    mockGetRooms.mockResolvedValue({ data: [roomState] })
    const { rooms, fetchRooms } = useRoomsStore(pinia)
    await fetchRooms()

    events.emit('reset', undefined)
    expect(rooms.value).toEqual([])
  })
})
