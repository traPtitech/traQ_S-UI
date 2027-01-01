import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'

import { rootChannelId } from '/@/lib/channelTree'
import { useChannelsStore } from '/@/store/entities/channels'
import { entityMitt } from '/@/store/entities/mitt'

const { getChannels, getChannel, on } = vi.hoisted(() => ({
  getChannels: vi.fn(),
  getChannel: vi.fn(),
  on: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: { getChannels, getChannel, getUserDMChannel: vi.fn() }
}))

vi.mock('/@/lib/websocket', () => ({ wsListener: { on } }))

const channel = <T extends string | null>(
  id: string,
  parentId: T,
  children: string[] = []
) => ({
  id,
  name: id,
  parentId,
  children,
  archived: false,
  force: false,
  topic: ''
})

describe.each([null, rootChannelId])('root parentId %s', root => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('normalizes only top-level channels in the list', async () => {
    const store = useChannelsStore(createPinia())
    const child = channel('child', 'parent')
    getChannels.mockResolvedValueOnce({
      data: { public: [channel('parent', root, ['child']), child], dm: [] }
    })

    await store.ensureChannels()

    expect(store.channelsMap.value.get('parent')?.parentId).toBe(rootChannelId)
    expect(store.channelsMap.value.get('child')).toEqual(child)
  })

  it('merges a creation and deletion into an older snapshot including the parent', async () => {
    const store = useChannelsStore(createPinia())
    const remove = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_DELETED'
    )?.[1]
    const parent = channel('parent', root, ['old'])
    const response = Promise.withResolvers<{
      data: { public: ReturnType<typeof channel>[] }
    }>()
    getChannels.mockReturnValueOnce(response.promise)
    const loading = store.ensureChannels()

    remove({ id: 'old' })
    getChannel
      .mockResolvedValueOnce({ data: channel('new', 'parent') })
      .mockResolvedValueOnce({ data: channel('parent', root, ['new']) })
    await store.addChannel({ channelId: 'new' })
    response.resolve({ data: { public: [parent, channel('old', 'parent')] } })
    await loading

    expect(store.channelsMap.value.has('old')).toBe(false)
    expect(store.channelsMap.value.get('parent')?.children).toEqual(['new'])
    expect(getChannels).toHaveBeenCalledOnce()
  })

  it('ignores a failed update from a previous session', async () => {
    useChannelsStore(createPinia())
    const update = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_UPDATED'
    )?.[1]
    const reset = on.mock.calls.find(([event]) => event === 'reset')?.[1]
    getChannel.mockRejectedValueOnce(new Error('offline'))
    update({ id: 'old' })
    reset()
    await flushPromises()
    expect(getChannels).not.toHaveBeenCalled()
  })

  it('adds a top-level channel without fetching the virtual root', async () => {
    const store = useChannelsStore(createPinia())
    getChannel.mockResolvedValueOnce({ data: channel('new', root) })

    await store.addChannel({ channelId: 'new' })

    expect(getChannel).toHaveBeenCalledExactlyOnceWith('new')
    expect(store.channelsMap.value.get('new')?.parentId).toBe(rootChannelId)
  })

  it('preserves a parent update while adding a child', async () => {
    const store = useChannelsStore(createPinia())
    const update = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_UPDATED'
    )?.[1]
    const parent = channel('parent', root, ['child'])
    const renamed = { ...parent, name: 'renamed' }
    const refresh = Promise.withResolvers<{ data: typeof parent }>()
    const emit = vi.spyOn(entityMitt, 'emit')

    getChannel
      .mockResolvedValueOnce({ data: channel('child', 'parent') })
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce({ data: renamed })

    const adding = store.addChannel({ channelId: 'child' })
    await flushPromises()

    update({ id: 'parent' })
    await flushPromises()

    refresh.resolve({ data: parent })
    await adding

    expect(emit).toHaveBeenCalledWith(
      'addChannel',
      expect.objectContaining({ name: 'renamed' })
    )
    expect(store.channelsMap.value.get('parent')?.name).toBe('renamed')
  })

  it('keeps the hierarchy acyclic when the second move completes first', async () => {
    const store = useChannelsStore(createPinia())
    const update = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_UPDATED'
    )?.[1]

    // A/B から B/A への組み替え中に一時的な循環が生じる順序
    store.channelsMap.value.set('A', channel('A', rootChannelId, ['B']))
    store.channelsMap.value.set('B', channel('B', 'A'))

    const emit = vi.spyOn(entityMitt, 'emit')
    const movedB = channel('B', root)
    const pending = Promise.withResolvers<{ data: typeof movedB }>()
    const a = channel('A', 'B')
    const b = channel('B', root, ['A'])

    getChannel
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: a })
    getChannels.mockResolvedValueOnce({ data: { public: [a, b], dm: [] } })

    update({ id: 'B' })
    update({ id: 'A' })
    await flushPromises()

    const snapshot = () => [
      store.channelsMap.value.get('A')?.parentId,
      store.channelsMap.value.get('B')?.parentId,
      store.channelsMap.value.get('B')?.children
    ]
    const beforeLateResponse = snapshot()

    pending.resolve({ data: movedB })
    await flushPromises()

    expect(beforeLateResponse).toEqual(['B', rootChannelId, ['A']])
    expect(snapshot()).toEqual(beforeLateResponse)
    expect(emit).toHaveBeenCalledWith(
      'updateChannel',
      expect.objectContaining({
        oldPath: 'A/B',
        newChannel: channel('B', rootChannelId, ['A'])
      })
    )
  })

  it('fetches only missing parents when moving to and from the root', async () => {
    const store = useChannelsStore(createPinia())
    const update = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_UPDATED'
    )?.[1]
    store.channelsMap.value.set('child', channel('child', rootChannelId))

    for (const parentId of ['parent', root]) {
      const children = parentId === 'parent' ? ['child'] : []
      getChannel.mockResolvedValueOnce({ data: channel('child', parentId) })
      if (parentId === 'parent') {
        getChannel.mockResolvedValueOnce({
          data: channel('parent', root, children)
        })
      }

      update({ id: 'child' })

      await vi.waitFor(() => {
        expect(store.channelsMap.value.get('child')?.parentId).toBe(
          parentId ?? rootChannelId
        )
        expect(store.channelsMap.value.get('parent')).toEqual(
          channel('parent', rootChannelId, children)
        )
      })
    }

    expect(getChannels).not.toHaveBeenCalled()
    expect(getChannel.mock.calls).toEqual([['child'], ['parent'], ['child']])
  })
})

describe('overlapping channel requests', () => {
  beforeEach(() => vi.resetAllMocks())

  const emit = (type: string, id: string) => {
    const handler = on.mock.calls.find(([event]) => event === type)?.[1]
    if (!handler) throw new Error('Missing handler')
    handler({ id })
  }

  it.each([true, false])(
    'recovers a missed change if a detail fails during the initial load (detail first: %s)',
    async detailFirst => {
      const store = useChannelsStore(createPinia())
      const snapshot = Promise.withResolvers<{
        data: { public: ReturnType<typeof channel>[] }
      }>()
      const detail = Promise.withResolvers<never>()
      const stale = channel('child', null)
      const updated = { ...stale, name: 'new name' }
      getChannels
        .mockReturnValueOnce(snapshot.promise)
        .mockResolvedValueOnce({ data: { public: [updated] } })
      getChannel.mockReturnValueOnce(detail.promise)
      const loading = store.ensureChannels()
      emit('CHANNEL_UPDATED', 'child')

      if (detailFirst) {
        detail.reject(new Error('offline'))
        await flushPromises()
      }

      snapshot.resolve({ data: { public: [stale] } })
      await loading
      if (!detailFirst) detail.reject(new Error('offline'))
      await flushPromises()

      expect(store.channelsMap.value.get('child')?.name).toBe(updated.name)
      expect(getChannels).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps a shared creation pending through a failed parent lookup', async () => {
    const store = useChannelsStore(createPinia())
    const child = channel('child', 'parent')
    const parent = channel('parent', null, ['child'])
    const list = Promise.withResolvers<unknown>()
    getChannel
      .mockResolvedValueOnce({ data: child })
      .mockRejectedValueOnce(new Error('parent unavailable'))
    getChannels.mockReturnValueOnce(list.promise)

    const adding = store.addChannel({ channelId: child.id })
    emit('CHANNEL_CREATED', child.id)
    await flushPromises()
    expect(store.isChannelUpdating(child.id)).toBe(true)
    expect(getChannels).toHaveBeenCalledOnce()

    list.resolve({ data: { public: [parent, child] } })
    await adding
    expect(store.isChannelUpdating(child.id)).toBe(false)
    expect(store.channelsMap.value.get(child.id)).toEqual(child)
  })

  it('does not repeat a failed reload after detecting a cycle', async () => {
    const store = useChannelsStore(createPinia())
    store.channelsMap.value.set('a', channel('a', rootChannelId, ['b']))
    store.channelsMap.value.set('b', channel('b', 'a'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    const error = new Error('offline')
    getChannel.mockResolvedValueOnce({ data: channel('a', 'b') })
    getChannels.mockRejectedValueOnce(error)

    emit('CHANNEL_UPDATED', 'a')
    await flushPromises()
    expect(log).toHaveBeenCalledWith(error)
    expect(getChannels).toHaveBeenCalledOnce()
    expect(store.isChannelUpdating('a')).toBe(false)
    expect(store.channelsMap.value.get('a')?.parentId).toBe(rootChannelId)
  })

  it.each([true, false])(
    'does not reload on a late failure after deletion or a newer update (delete: %s)',
    async deleted => {
      const store = useChannelsStore(createPinia())
      const detail = Promise.withResolvers<never>()
      getChannel
        .mockReturnValueOnce(detail.promise)
        .mockResolvedValueOnce({ data: channel('child', null) })
      getChannels.mockResolvedValue({ data: { public: [] } })
      emit('CHANNEL_UPDATED', 'child')
      emit(deleted ? 'CHANNEL_DELETED' : 'CHANNEL_UPDATED', 'child')
      await flushPromises()
      detail.reject(new Error('stale'))
      await flushPromises()

      expect(getChannels).not.toHaveBeenCalled()
      expect(store.channelsMap.value.has('child')).toBe(!deleted)
    }
  )

  it('does not revive a removed channel when the parent request resolves last', async () => {
    const store = useChannelsStore(createPinia())
    const parent = channel('parent', null, ['child'])
    const response = Promise.withResolvers<{ data: typeof parent }>()
    getChannel
      .mockResolvedValueOnce({ data: channel('child', 'parent') })
      .mockReturnValueOnce(response.promise)
    emit('CHANNEL_CREATED', 'child')
    await flushPromises()
    emit('CHANNEL_DELETED', 'child')
    response.resolve({ data: parent })
    await flushPromises()

    expect(store.channelsMap.value.size).toBe(0)
    expect(getChannels).not.toHaveBeenCalled()
  })

  it('detaches a moved child from a parent learned during the update', async () => {
    const store = useChannelsStore(createPinia())
    const detail = Promise.withResolvers<{ data: ReturnType<typeof channel> }>()
    getChannels.mockResolvedValueOnce({
      data: {
        public: [
          channel('p', null, ['child']),
          channel('q', null),
          channel('child', 'p')
        ]
      }
    })
    getChannel
      .mockReturnValueOnce(detail.promise)
      .mockResolvedValueOnce({ data: channel('q', null, ['child']) })
    const loading = store.ensureChannels()
    emit('CHANNEL_UPDATED', 'child')
    await loading
    detail.resolve({ data: channel('child', 'q') })
    await flushPromises()

    expect(store.channelsMap.value.get('p')?.children).toEqual([])
    expect(store.channelsMap.value.get('q')?.children).toEqual(['child'])
  })

  it('preserves sibling changes when a parent update arrives late', async () => {
    const store = useChannelsStore(createPinia())
    const parent = channel('p', null, ['child'])
    getChannels.mockResolvedValueOnce({
      data: { public: [parent, channel('child', 'p')] }
    })
    await store.ensureChannels()
    getChannel.mockResolvedValueOnce({ data: { ...parent, name: 'renamed' } })
    emit('CHANNEL_UPDATED', 'p')
    emit('CHANNEL_DELETED', 'child')
    await flushPromises()
    expect(store.channelsMap.value.get('p')?.name).toBe('renamed')
    expect(store.channelsMap.value.get('p')?.children).toEqual([])
  })

  it('retries before publishing a cycle revealed by the initial list', async () => {
    const store = useChannelsStore(createPinia())
    type Response = { data: { public: ReturnType<typeof channel>[] } }
    const old = Promise.withResolvers<Response>()
    const fresh = Promise.withResolvers<Response>()
    getChannels
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise)
    const a = channel('a', 'c')
    const c = channel('c', 'b', ['a'])
    getChannel
      .mockResolvedValueOnce({ data: a })
      .mockResolvedValueOnce({ data: c })
    const loading = store.ensureChannels()
    emit('CHANNEL_UPDATED', 'a')
    await flushPromises()
    old.resolve({
      data: {
        public: [
          channel('a', null, ['b']),
          channel('b', 'a', ['c']),
          channel('c', 'b')
        ]
      }
    })
    await flushPromises()
    expect(store.channelsAvailable.value).toBe(false)
    expect(getChannels).toHaveBeenCalledTimes(2)
    fresh.resolve({ data: { public: [channel('b', null, ['c']), c, a] } })
    await loading
    expect(store.channelsAvailable.value).toBe(true)
    expect(store.channelsMap.value.get('b')?.parentId).toBe(rootChannelId)
  })

  it('shares creation with the socket and resolves even when the list already has the channel', async () => {
    const store = useChannelsStore(createPinia())
    const child = channel('child', null)
    const detail = Promise.withResolvers<{ data: typeof child }>()
    getChannel.mockReturnValueOnce(detail.promise)
    getChannels.mockResolvedValueOnce({ data: { public: [child] } })
    const loading = store.ensureChannels()
    const adding = store.addChannel({ channelId: 'child' })
    emit('CHANNEL_CREATED', 'child')
    await loading
    detail.resolve({ data: child })
    await adding
    await store.addChannel({ channelId: 'child' })
    expect(getChannel).toHaveBeenCalledOnce()
    expect(store.channelsMap.value.get('child')?.name).toBe('child')
  })

  it.each([true, false])(
    'keeps the latest move on reconnect (older detail first: %s)',
    async detailFirst => {
      const store = useChannelsStore(createPinia())
      const snapshot = (parent: string) => ({
        data: {
          public: [
            ...['p', 'q', 'r'].map(id =>
              channel(id, null, id === parent ? ['child'] : [])
            ),
            channel('child', parent)
          ]
        }
      })
      getChannels.mockResolvedValueOnce(snapshot('p'))
      await store.ensureChannels()
      const list = Promise.withResolvers<ReturnType<typeof snapshot>>()
      const detail = Promise.withResolvers<{
        data: ReturnType<typeof channel>
      }>()
      getChannel.mockReturnValueOnce(detail.promise)
      getChannels.mockReturnValueOnce(list.promise)
      emit('CHANNEL_UPDATED', 'child')
      emit('ready', '')
      if (detailFirst) {
        detail.resolve({ data: channel('child', 'q') })
        await flushPromises()
      }
      list.resolve(snapshot('r'))
      await flushPromises()
      detail.resolve({ data: channel('child', 'q') })
      await flushPromises()
      expect(store.channelsMap.value.get('child')?.parentId).toBe('r')
      expect(store.channelsMap.value.get('q')?.children).toEqual([])
      expect(store.channelsMap.value.get('r')?.children).toEqual(['child'])
    }
  )
})
