import { createPinia, setActivePinia } from 'pinia'

import { useOnlineUsers } from '/@/store/domain/onlineUsers'
import type { UserId } from '/@/types/entity-ids'

const { mockGetOnlineUsers, mockWsListener } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()

  return {
    mockGetOnlineUsers: vi.fn(),
    mockWsListener: {
      on: vi.fn((type: string, listener: (payload: unknown) => void) => {
        const typeListeners = listeners.get(type) ?? new Set()
        typeListeners.add(listener)
        listeners.set(type, typeListeners)
      }),
      emit: (type: string, payload: unknown) => {
        listeners.get(type)?.forEach(listener => listener(payload))
      },
      clear: () => {
        listeners.clear()
      }
    }
  }
})

vi.mock('/@/lib/apis', () => ({
  default: {
    getOnlineUsers: mockGetOnlineUsers
  }
}))

vi.mock('/@/lib/websocket', () => ({
  wsListener: mockWsListener
}))

describe('onlineUsers store', () => {
  beforeEach(() => {
    mockGetOnlineUsers.mockReset()
    mockWsListener.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('preserves websocket updates received during an HTTP fetch', async () => {
    vi.useFakeTimers()
    const initiallyOnline = '11111111-1111-4111-8111-111111111111' as UserId
    const becameOnline = '22222222-2222-4222-8222-222222222222' as UserId
    const stayedOnline = '33333333-3333-4333-8333-333333333333' as UserId
    const offlineAt = '2030-01-02T03:05:00Z'
    vi.setSystemTime(new Date('2040-01-01T00:00:00Z'))
    let resolveFetch!: (response: { data: UserId[] }) => void
    mockGetOnlineUsers.mockReturnValueOnce(
      new Promise(resolve => {
        resolveFetch = resolve
      })
    )

    const pinia = createPinia()
    setActivePinia(pinia)
    const {
      ensureOnlineUsers,
      lastOnlineAt,
      onlineUsers,
      onlineUsersAvailable
    } = useOnlineUsers(pinia)
    expect(onlineUsersAvailable.value).toBe(false)
    const fetch = ensureOnlineUsers()

    mockWsListener.emit('USER_ONLINE', { id: becameOnline })
    mockWsListener.emit('USER_OFFLINE', {
      id: initiallyOnline,
      last_online: offlineAt
    })
    expect(onlineUsersAvailable.value).toBe(false)
    resolveFetch({ data: [initiallyOnline, stayedOnline] })

    await fetch
    expect(onlineUsers.value).toEqual(new Set([becameOnline, stayedOnline]))
    expect(lastOnlineAt.value).toEqual(new Map([[initiallyOnline, offlineAt]]))
    expect(onlineUsersAvailable.value).toBe(true)
  })

  it('keeps the online status unknown after a failed initial fetch until a retry succeeds', async () => {
    const error = new Error('network unavailable')
    mockGetOnlineUsers
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ data: [] })
    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, onlineUsersAvailable } = useOnlineUsers(pinia)

    await expect(ensureOnlineUsers()).rejects.toBe(error)
    expect(onlineUsersAvailable.value).toBe(false)

    await ensureOnlineUsers()
    expect(onlineUsersAvailable.value).toBe(true)
  })

  it('ignores a snapshot from before reconnect and keeps tracking live updates', async () => {
    const staleUser = '11111111-1111-4111-8111-111111111111' as UserId
    const currentUser = '22222222-2222-4222-8222-222222222222' as UserId
    const becameOnline = '33333333-3333-4333-8333-333333333333' as UserId
    const initialRequest = Promise.withResolvers<{ data: UserId[] }>()
    const reconnectRequest = Promise.withResolvers<{ data: UserId[] }>()

    mockGetOnlineUsers
      .mockReturnValueOnce(initialRequest.promise)
      .mockReturnValueOnce(reconnectRequest.promise)

    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, onlineUsers, onlineUsersAvailable } =
      useOnlineUsers(pinia)
    const initialFetch = ensureOnlineUsers()

    mockWsListener.emit('ready', undefined)
    expect(mockGetOnlineUsers).toHaveBeenCalledTimes(2)

    initialRequest.resolve({ data: [staleUser] })
    await initialFetch
    expect(onlineUsers.value.has(staleUser)).toBe(false)
    expect(onlineUsersAvailable.value).toBe(false)

    mockWsListener.emit('USER_ONLINE', { id: becameOnline })
    const reconnectFetch = ensureOnlineUsers()
    expect(mockGetOnlineUsers).toHaveBeenCalledTimes(2)

    reconnectRequest.resolve({ data: [currentUser] })
    await reconnectFetch
    expect(onlineUsers.value).toEqual(new Set([currentUser, becameOnline]))
    expect(onlineUsersAvailable.value).toBe(true)
  })

  it('preserves an offline timestamp across a refresh', async () => {
    const userId = '11111111-1111-4111-8111-111111111111' as UserId
    const offlineAt = '2030-01-02T03:05:00Z'
    mockGetOnlineUsers
      .mockResolvedValueOnce({ data: [userId] })
      .mockResolvedValueOnce({ data: [] })

    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, lastOnlineAt } = useOnlineUsers(pinia)
    await ensureOnlineUsers()

    mockWsListener.emit('USER_OFFLINE', { id: userId, last_online: offlineAt })
    mockWsListener.emit('ready', undefined)
    await ensureOnlineUsers()

    expect(lastOnlineAt.value.get(userId)).toBe(offlineAt)
  })

  it('does not invent timestamps from snapshots, online events, or ping', async () => {
    vi.useFakeTimers()
    const userId = '11111111-1111-4111-8111-111111111111' as UserId
    const browserTime = new Date('2040-01-01T00:00:00Z')
    mockGetOnlineUsers.mockResolvedValueOnce({ data: [userId] })

    vi.setSystemTime(browserTime)
    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, lastOnlineAt } = useOnlineUsers(pinia)
    await ensureOnlineUsers()
    mockWsListener.emit('USER_ONLINE', { id: userId })
    mockWsListener.emit('PING', null)
    expect(lastOnlineAt.value.size).toBe(0)
  })

  it('accepts offline events from older servers without inventing a timestamp', async () => {
    const userId = '11111111-1111-4111-8111-111111111111' as UserId
    mockGetOnlineUsers.mockResolvedValueOnce({ data: [userId] })
    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, onlineUsers, lastOnlineAt } =
      useOnlineUsers(pinia)
    await ensureOnlineUsers()

    mockWsListener.emit('USER_OFFLINE', { id: userId })

    expect(onlineUsers.value.has(userId)).toBe(false)
    expect(lastOnlineAt.value.has(userId)).toBe(false)
  })

  it('invalidates the online snapshot until reconnect refresh succeeds', async () => {
    const reconnectRequest = Promise.withResolvers<{ data: UserId[] }>()

    mockGetOnlineUsers
      .mockResolvedValueOnce({ data: [] })
      .mockReturnValueOnce(reconnectRequest.promise)

    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, onlineUsersAvailable } = useOnlineUsers(pinia)
    await ensureOnlineUsers()

    mockWsListener.emit('ready', undefined)

    expect(onlineUsersAvailable.value).toBe(false)

    reconnectRequest.resolve({ data: [] })
    await ensureOnlineUsers()
    expect(onlineUsersAvailable.value).toBe(true)
  })

  it('retries a failed refresh on the next connection only within the requesting session', async () => {
    const userId = '11111111-1111-4111-8111-111111111111' as UserId
    mockGetOnlineUsers
      .mockResolvedValueOnce({ data: [] })
      .mockRejectedValueOnce(new Error('temporary network failure'))
      .mockResolvedValueOnce({ data: [userId] })

    const { ensureOnlineUsers, onlineUsers, onlineUsersAvailable } =
      useOnlineUsers(createPinia())

    mockWsListener.emit('ready', undefined)
    expect(mockGetOnlineUsers).not.toHaveBeenCalled()
    await ensureOnlineUsers()

    mockWsListener.emit('ready', undefined)
    await expect(ensureOnlineUsers()).rejects.toThrow(
      'temporary network failure'
    )
    expect(onlineUsersAvailable.value).toBe(false)

    mockWsListener.emit('ready', undefined)
    expect(mockGetOnlineUsers).toHaveBeenCalledTimes(3)
    await vi.waitFor(() => expect(onlineUsersAvailable.value).toBe(true))
    expect(onlineUsers.value).toEqual(new Set([userId]))

    mockWsListener.emit('reset', undefined)
    mockWsListener.emit('ready', undefined)
    expect(mockGetOnlineUsers).toHaveBeenCalledTimes(3)
    expect(onlineUsersAvailable.value).toBe(false)
  })

  it('retries a failed reconnect snapshot when a profile requests online status', async () => {
    const userId = '11111111-1111-4111-8111-111111111111' as UserId
    const error = new Error('temporary network failure')

    mockGetOnlineUsers
      .mockResolvedValueOnce({ data: [] })
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ data: [userId] })

    const pinia = createPinia()
    setActivePinia(pinia)
    const { ensureOnlineUsers, onlineUsers, onlineUsersAvailable } =
      useOnlineUsers(pinia)
    await ensureOnlineUsers()

    mockWsListener.emit('ready', undefined)
    await expect(ensureOnlineUsers()).rejects.toBe(error)
    expect(onlineUsersAvailable.value).toBe(false)

    await ensureOnlineUsers()
    expect(onlineUsers.value).toEqual(new Set([userId]))
    expect(onlineUsersAvailable.value).toBe(true)
    expect(mockGetOnlineUsers).toHaveBeenCalledTimes(3)
  })
})
