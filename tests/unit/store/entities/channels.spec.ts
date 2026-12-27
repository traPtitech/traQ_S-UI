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

    await store.fetchChannels()

    expect(store.channelsMap.value.get('parent')?.parentId).toBe(rootChannelId)
    expect(store.channelsMap.value.get('child')).toEqual(child)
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

    store.channelsMap.value.set('parent', channel('parent', rootChannelId))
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
      'updateChannel',
      expect.objectContaining({
        oldPath: 'parent',
        newChannel: expect.objectContaining({ name: 'renamed' })
      })
    )
    expect(store.channelsMap.value.get('parent')?.name).toBe('renamed')
  })

  it('refreshes only real parents when moving to and from the root', async () => {
    const store = useChannelsStore(createPinia())
    const update = on.mock.calls.find(
      ([event]) => event === 'CHANNEL_UPDATED'
    )?.[1]
    store.channelsMap.value.set('child', channel('child', rootChannelId))

    for (const parentId of ['parent', root]) {
      const children = parentId === 'parent' ? ['child'] : []
      getChannel
        .mockResolvedValueOnce({ data: channel('child', parentId) })
        .mockResolvedValueOnce({ data: channel('parent', root, children) })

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

    expect(getChannel.mock.calls).toEqual([
      ['child'],
      ['parent'],
      ['child'],
      ['parent']
    ])
  })
})
