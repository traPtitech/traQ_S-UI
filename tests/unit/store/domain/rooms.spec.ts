import type { User } from '@traptitech/traq'

import { ref } from 'vue'

import { type Pinia, createPinia } from 'pinia'

import type { NormalizedChannel } from '/@/lib/channelTree'
import { useRoomsStore } from '/@/store/domain/rooms'
import { useChannelsStore } from '/@/store/entities/channels'
import { useUsersStore } from '/@/store/entities/users'

const { listeners, mockGetRooms } = vi.hoisted(() => ({
  listeners: new Map<string, (event: unknown) => void>(),
  mockGetRooms: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({ default: { getRooms: mockGetRooms } }))
vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: (name: string, handler: (event: unknown) => void) => {
      listeners.set(name, handler)
    }
  }
}))
vi.mock('/@/store/entities/channels', () => ({ useChannelsStore: vi.fn() }))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: vi.fn() }))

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
      listeners.get('QALL_ROOM_STATE_CHANGED')?.({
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

  it('keeps a websocket update that arrived while fetching', async () => {
    let resolveFetch: (value: unknown) => void = () => undefined
    mockGetRooms.mockReturnValue(
      new Promise(resolve => {
        resolveFetch = resolve
      })
    )
    const { rooms, fetchRooms } = useRoomsStore(pinia)

    const fetching = fetchRooms()
    expect(mockGetRooms).toHaveBeenCalledOnce()
    listeners.get('QALL_ROOM_STATE_CHANGED')?.({ roomStates: [] })
    resolveFetch({ data: [roomState] })
    await fetching

    expect(rooms.value).toHaveLength(0)
  })

  it.each([
    ['before', [0, 1]],
    ['after', [1, 0]]
  ])(
    'drops people who left while disconnected when the old request finishes %s the new one',
    async (_, order) => {
      usersMap.value = new Map([[userId, { id: userId } as User]])
      const requests: ((value: unknown) => void)[] = []
      mockGetRooms.mockImplementation(
        () => new Promise(resolve => requests.push(resolve))
      )
      const { rooms, fetchRooms } = useRoomsStore(pinia)
      const fetching = fetchRooms()

      listeners.get('reconnect')?.(undefined)
      expect(requests).toHaveLength(2)
      const responses = [{ data: [roomState] }, { data: [] }]
      for (const index of order) {
        requests[index]?.(responses[index])
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      await fetching

      expect(rooms.value).toEqual([])
    }
  )

  it('shows the calls of the first request when the one after a reconnect fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let resolveFirst: (value: unknown) => void = () => undefined
    mockGetRooms
      .mockReturnValueOnce(new Promise(resolve => (resolveFirst = resolve)))
      .mockRejectedValueOnce(new Error('offline'))
    const { rooms, fetchRooms } = useRoomsStore(pinia)
    const fetching = fetchRooms()

    listeners.get('reconnect')?.(undefined)
    await new Promise(resolve => setTimeout(resolve, 0))
    resolveFirst({ data: [roomState] })
    await fetching

    expect(rooms.value).toHaveLength(1)
  })
})
