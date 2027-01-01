import { ChannelViewState } from '@traptitech/traq'

import { ref } from 'vue'

import { createPinia } from 'pinia'

import { useRoomsStore } from '/@/store/domain/rooms'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useViewStatesStore } from '/@/store/domain/viewStates'

const { socket, stars, rooms, views } = await vi.hoisted(async () => ({
  socket: (await import('mitt')).default<Record<string, unknown>>(),
  stars: vi.fn(),
  rooms: vi.fn(),
  views: vi.fn()
}))
const channelsMap = ref(new Map<string, { id: string }>())
const usersMap = ref(new Map<string, { id: string }>())

vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))
vi.mock('/@/lib/apis', () => ({
  default: { getMyStars: stars, getRooms: rooms, getMyViewStates: views }
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap })
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({ usersMap })
}))

beforeEach(() => {
  vi.resetAllMocks()
  socket.all.clear()
  usersMap.value.clear()
  channelsMap.value.clear()
})

it.each([true, false])(
  'keeps the last star change for each channel through a pending request (failure: %s)',
  async fails => {
    const state = useStarredChannels(createPinia())
    const response = Promise.withResolvers<{ data: string[] }>()
    stars.mockReturnValueOnce(response.promise)
    const initial = state.ensureStarredChannels()
    socket.emit('CHANNEL_STARED', { id: 'a' })
    socket.emit('CHANNEL_UNSTARED', { id: 'a' })
    socket.emit('CHANNEL_STARED', { id: 'b' })
    socket.emit('CHANNEL_DELETED', { id: 'removed' })
    if (fails) {
      response.reject(new Error('offline'))
      await expect(initial).rejects.toThrow('offline')
      expect([...state.starredChannelSet.value]).toEqual(['b'])
      stars.mockResolvedValueOnce({ data: ['b', 'c'] })
      await state.ensureStarredChannels()
    } else {
      response.resolve({ data: ['a', 'c', 'removed'] })
      await initial
    }
    expect(state.starredChannelSet.value).toEqual(new Set(['b', 'c']))
    expect(stars).toHaveBeenCalledTimes(fails ? 2 : 1)
  }
)

it.each([true, false])(
  'unblocks view-state consumers before a stale HTTP request finishes (failure: %s)',
  async fails => {
    const state = useViewStatesStore(createPinia())
    const response = Promise.withResolvers<{ data: never[] }>()
    views.mockReturnValueOnce(response.promise)
    const initial = state.ensureViewStates()
    const waiting = state.waitForCurrentSync()
    socket.emit('USER_VIEWSTATE_CHANGED', {
      view_states: [
        { key: 'tab', channelId: 'a', state: ChannelViewState.Monitoring }
      ]
    })
    await expect(waiting).resolves.toBeUndefined()
    expect(state.monitoringChannels.value.has('a')).toBe(true)

    if (fails) response.reject(new Error('offline'))
    else response.resolve({ data: [] })
    await initial
    await state.ensureViewStates()
    expect(state.monitoringChannels.value.has('a')).toBe(true)
    expect(views).toHaveBeenCalledOnce()
    socket.emit('reset', undefined)
    expect(state.monitoringChannels.value.size).toBe(0)
  }
)

it('joins a live Qall update with channels and users that load later', async () => {
  const state = useRoomsStore(createPinia())
  const response = Promise.withResolvers<{ data: never[] }>()
  rooms.mockReturnValueOnce(response.promise)
  const initial = state.ensureRooms()
  socket.emit('QALL_ROOM_STATE_CHANGED', {
    roomStates: [
      {
        roomId: 'a',
        participants: [
          { identity: 'user-00000000-0000-0000-0000-000000000000' }
        ]
      }
    ]
  })
  expect(state.rooms.value).toEqual([])
  channelsMap.value.set('a', { id: 'a' })
  usersMap.value.set('user', { id: 'user' })
  response.resolve({ data: [] })
  await initial
  expect(state.rooms.value[0]?.participants[0]?.user.id).toBe('user')
  socket.emit('QALL_ROOM_STATE_CHANGED', { roomStates: [] })
  expect(state.rooms.value).toEqual([])
  expect(rooms).toHaveBeenCalledOnce()
})
