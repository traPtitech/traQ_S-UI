import type { Stamp } from '@traptitech/traq'

import { ref } from 'vue'

import { createPinia } from 'pinia'

import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useStampsStore } from '/@/store/entities/stamps'

type RecommendationsResponse = {
  data: { stampId: string; score: number }[]
}

const { mockGetMyStampRecommendations } = vi.hoisted(() => ({
  mockGetMyStampRecommendations: vi.fn<() => Promise<RecommendationsResponse>>()
}))

vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: vi.fn(), off: vi.fn() }
}))
vi.mock('/@/lib/apis', () => ({
  default: { getMyStampRecommendations: mockGetMyStampRecommendations }
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: vi.fn()
}))

describe('useStampRecommendations', () => {
  beforeEach(() => {
    mockGetMyStampRecommendations.mockReset()
    vi.mocked(useStampsStore, { partial: true }).mockReturnValue({
      stampsMap: ref(
        new Map<string, Stamp>(
          ['a', 'b'].map(id => [
            id,
            {
              id,
              name: id,
              fileId: `${id}-file`,
              creatorId: 'user',
              isUnicode: false,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z'
            }
          ])
        )
      )
    })
  })

  it('shares concurrent requests and caches the completed result', async () => {
    const request = Promise.withResolvers<RecommendationsResponse>()
    mockGetMyStampRecommendations.mockReturnValueOnce(request.promise)
    const store = useStampRecommendations(createPinia())

    const first = store.ensureStampRecommendations()
    const second = store.ensureStampRecommendations()
    const forced = store.refreshStampRecommendations()
    expect(mockGetMyStampRecommendations).toHaveBeenCalledOnce()

    request.resolve({
      data: [
        { stampId: 'a', score: 1 },
        { stampId: 'b', score: 2 }
      ]
    })
    await Promise.all([first, second, forced])
    expect(store.stampRecommendations.value).toEqual(['b', 'a'])
    await store.ensureStampRecommendations()
    expect(mockGetMyStampRecommendations).toHaveBeenCalledOnce()
  })

  it('keeps local usage recorded during a request', async () => {
    const store = useStampRecommendations(createPinia())
    mockGetMyStampRecommendations.mockResolvedValueOnce({
      data: [{ stampId: 'b', score: 2 }]
    })
    const loading = store.ensureStampRecommendations()
    store.recordStampUsage('a')
    await loading
    expect(store.stampRecommendations.value).toEqual(['b', 'a'])
  })

  it('can explicitly refresh a completed request', async () => {
    mockGetMyStampRecommendations.mockResolvedValue({ data: [] })
    const store = useStampRecommendations(createPinia())

    await store.ensureStampRecommendations()
    await store.refreshStampRecommendations()

    expect(mockGetMyStampRecommendations).toHaveBeenCalledTimes(2)
  })

  it('can retry after a shared request fails', async () => {
    const request = Promise.withResolvers<RecommendationsResponse>()
    mockGetMyStampRecommendations.mockReturnValueOnce(request.promise)
    const store = useStampRecommendations(createPinia())

    const first = expect(store.ensureStampRecommendations()).rejects.toThrow(
      'network error'
    )
    const second = expect(store.ensureStampRecommendations()).rejects.toThrow(
      'network error'
    )
    request.reject(new Error('network error'))
    await Promise.all([first, second])

    mockGetMyStampRecommendations.mockResolvedValueOnce({ data: [] })
    await store.ensureStampRecommendations()

    expect(mockGetMyStampRecommendations).toHaveBeenCalledTimes(2)
  })
})
