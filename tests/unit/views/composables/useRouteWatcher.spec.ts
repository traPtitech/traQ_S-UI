import { effectScope, reactive, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'

import useRouteWatcher from '/@/views/composables/useRouteWatcher'

const mocks = vi.hoisted(() => ({
  route: {} as Record<string, unknown>,
  channels: {} as Record<string, unknown>,
  getChannel: vi.fn(),
  fetchThread: vi.fn(),
  fetchMessage: vi.fn(),
  fetchFileMetaData: vi.fn(),
  channelIdToLink: vi.fn(),
  syncFileModal: vi.fn(),
  closeNav: vi.fn(),
  primaryView: { value: { type: 'channel', channelId: '' } } as {
    value: Record<string, unknown>
  },
  replace: vi.fn(),
  moveThreadDraft: vi.fn(),
  channelPathStringToId: vi.fn(),
  channelIdToPathString: vi.fn(),
  changePrimaryViewToChannel: vi.fn(),
  changePrimaryViewToThread: vi.fn()
}))

vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({
    fetchThread: mocks.fetchThread
  })
}))
vi.mock('@tanstack/vue-query', () => ({
  useQueryClient: () => ({ query: mocks.fetchFileMetaData })
}))
vi.mock('/@/queries/messageResources', () => ({
  fileMetaOptions: (id: string) => ({ fileId: id })
}))
vi.mock('vue-router', () => ({ useRoute: () => mocks.route }))
vi.mock('/@/router', async () => ({
  ...(await import('/@/router/routes')),
  default: { replace: mocks.replace },
  fileQueryKey: 'file',
  getFileQueryId: (query: { file?: string }) => query.file,
  isFileModalRoute: (name: string) => name === 'channel',
  RouteName: {
    Channel: 'channel',
    File: 'file',
    Message: 'message',
    User: 'user'
  }
}))
vi.mock('/@/lib/apis', () => ({
  default: { getChannel: mocks.getChannel }
}))
vi.mock('/@/composables/dom/useRenderKey', () => ({
  useRenderKey: () => ({ refresh: vi.fn() })
}))
vi.mock('/@/composables/mainView/useNavigationController', () => ({
  default: () => ({ closeNav: mocks.closeNav })
}))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({
    channelIdToLink: mocks.channelIdToLink,
    channelPathStringToId: mocks.channelPathStringToId,
    channelIdToPathString: mocks.channelIdToPathString
  })
}))
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({ getStartupChannelPath: async () => 'general' })
}))
vi.mock('/@/store/domain/channelTree', () => ({
  useChannelTree: () => ({ channelTree: { value: { children: [{}] } } })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => mocks.channels
}))
vi.mock('/@/store/entities/clipFolders', () => ({
  useClipFoldersStore: () => ({})
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({
    fetchMessage: mocks.fetchMessage
  })
}))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: () => ({}) }))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({
    primaryView: mocks.primaryView,
    changePrimaryViewToChannel: mocks.changePrimaryViewToChannel,
    changePrimaryViewToThread: mocks.changePrimaryViewToThread
  })
}))
vi.mock('/@/store/ui/modal', () => ({
  useModalStore: () => ({
    syncFileModal: mocks.syncFileModal,
    clearModalState: vi.fn()
  })
}))
vi.mock('/@/store/ui/messageInputStateStore', () => ({
  useMessageInputStateStore: () => ({
    restoringPromise: Promise.resolve(),
    moveThreadDraft: mocks.moveThreadDraft
  })
}))

describe('useRouteWatcher channel routes', () => {
  const threadId = '10000000-0000-4000-8000-000000000001'
  const parentMessageId = '10000000-0000-4000-8000-000000000002'
  let scope: ReturnType<typeof effectScope>

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.fetchThread.mockImplementation(
      async (id: string) => (await mocks.getChannel(id))?.data
    )
    mocks.primaryView.value = { type: 'channel', channelId: '' }
    mocks.route = reactive({
      name: 'channel',
      params: { channel: `missing/parent/${threadId}` },
      query: { message: 'entry-message' }
    })
    mocks.channels = {
      channelsMap: ref(new Map()),
      dmChannelsMap: ref(new Map()),
      bothChannelsMapInitialFetchPromise: Promise.resolve()
    }
    mocks.channelPathStringToId.mockReturnValue(null)
    scope = effectScope()
  })

  afterEach(() => scope.stop())

  const open = () => {
    const watcher = scope.run(() => useRouteWatcher())
    if (!watcher) throw new Error('inactive scope')
    watcher.triggerRouteParamChange()
    return watcher.routeWatcherState
  }

  test('opens a thread using the final UUID without resolving its parent path', async () => {
    mocks.getChannel.mockResolvedValue({
      data: { id: threadId, parentMessageId: 'parent-message' }
    })
    const state = open()
    await flushPromises()

    expect(mocks.getChannel).toHaveBeenCalledWith(threadId)
    expect(mocks.changePrimaryViewToThread).toHaveBeenCalledWith({
      channelId: threadId,
      entryMessageId: 'entry-message'
    })
    expect(state.view).toBe('main')
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test('opens the linked message without entering a draft and keeps the file open', async () => {
    mocks.route['name'] = 'message'
    mocks.route['params'] = { id: 'linked-message' }
    mocks.route['query'] = {
      'parent-message': parentMessageId,
      message: 'old-message',
      file: 'file-id'
    }
    mocks.channels['channelsMap'] = ref(new Map([['channel-id', {}]]))
    mocks.fetchMessage.mockResolvedValue({
      id: 'linked-message',
      channelId: 'channel-id'
    })
    mocks.channelIdToLink.mockReturnValue('/channels/general')

    open()
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith({
      path: '/channels/general',
      query: { message: 'linked-message', file: 'file-id' }
    })
  })

  test('opens a resolved channel without requesting a thread', async () => {
    mocks.channelPathStringToId.mockReturnValue('channel-id')
    open()
    await flushPromises()

    expect(mocks.changePrimaryViewToChannel).toHaveBeenCalledWith({
      channelId: 'channel-id',
      entryMessageId: 'entry-message'
    })
    expect(mocks.getChannel).not.toHaveBeenCalled()
  })

  test('opens a thread draft from the URL and restores the channel when its query is removed', async () => {
    mocks.channelPathStringToId.mockReturnValue('channel-id')
    mocks.fetchMessage.mockResolvedValue({ channelId: 'channel-id' })
    mocks.route['params'] = { channel: 'general' }
    mocks.route['query'] = {
      message: 'entry-message',
      'parent-message': parentMessageId
    }

    open()
    await flushPromises()

    expect(mocks.primaryView.value).toEqual({
      type: 'thread-draft',
      channelId: 'channel-id',
      parentMessageId
    })
    expect(mocks.getChannel).not.toHaveBeenCalled()

    const draft = mocks.primaryView.value
    mocks.route['query'] = { 'parent-message': parentMessageId }
    await flushPromises()
    expect(mocks.primaryView.value).toBe(draft)
    expect(mocks.fetchMessage).toHaveBeenCalledTimes(1)

    mocks.route['query'] = { message: 'entry-message' }
    await flushPromises()

    expect(mocks.changePrimaryViewToChannel).toHaveBeenCalledWith({
      channelId: 'channel-id',
      entryMessageId: 'entry-message'
    })
  })

  test('replaces the draft URL when the parent message already has a thread', async () => {
    mocks.channelPathStringToId.mockReturnValue('channel-id')
    mocks.channelIdToPathString.mockReturnValue('actual/parent')
    mocks.route['params'] = { channel: 'general' }
    mocks.route['query'] = {
      'parent-message': parentMessageId,
      message: 'entry-message',
      extra: 'value'
    }
    mocks.route['hash'] = '#anchor'
    mocks.fetchMessage.mockResolvedValue({ channelId: 'channel-id', threadId })

    open()
    await flushPromises()

    expect(mocks.fetchMessage).toHaveBeenCalledExactlyOnceWith({
      messageId: parentMessageId,
      ignoreCache: true
    })
    expect(mocks.primaryView.value['type']).not.toBe('thread-draft')
    expect(mocks.moveThreadDraft).toHaveBeenCalledExactlyOnceWith(
      parentMessageId,
      threadId
    )
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
      path: `/channels/actual/parent/${threadId}`,
      query: { extra: 'value' },
      hash: '#anchor'
    })
  })

  test('rejects a draft URL for a message in another channel', async () => {
    mocks.channelPathStringToId.mockReturnValue('channel-id')
    mocks.route['params'] = { channel: 'general' }
    mocks.route['query'] = { 'parent-message': parentMessageId }
    mocks.fetchMessage.mockResolvedValue({
      channelId: 'other-channel',
      threadId
    })

    const state = open()
    await flushPromises()

    expect(state.view).toBe('not-found')
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test.each([`missing/parent/${threadId}`, threadId])(
    'replaces %s with the actual parent path and preserves query and hash',
    async channelParam => {
      mocks.route['params'] = { channel: channelParam }
      mocks.route['query'] = { message: 'entry-message', extra: 'value' }
      mocks.route['hash'] = '#anchor'
      mocks.getChannel.mockResolvedValue({
        data: {
          id: threadId,
          parentId: 'parent-id',
          parentMessageId: 'parent-message'
        }
      })
      mocks.channelIdToPathString.mockReturnValue('actual/parent')
      const state = open()
      await flushPromises()

      expect(mocks.channelIdToPathString).toHaveBeenCalledWith('parent-id')
      expect(mocks.replace).toHaveBeenCalledWith({
        path: `/channels/actual/parent/${threadId}`,
        query: { message: 'entry-message', extra: 'value' },
        hash: '#anchor'
      })
      expect(state.view).toBe('main')
    }
  )

  test('does not redirect an already canonical thread URL', async () => {
    mocks.route['params'] = { channel: `actual/parent/${threadId}` }
    mocks.getChannel.mockResolvedValue({
      data: {
        id: threadId,
        parentId: 'parent-id',
        parentMessageId: 'parent-message'
      }
    })
    mocks.channelIdToPathString.mockReturnValue('actual/parent')
    open()
    await flushPromises()

    expect(mocks.changePrimaryViewToThread).toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test('keeps the thread view when the parent path cannot be resolved', async () => {
    mocks.getChannel.mockResolvedValue({
      data: {
        id: threadId,
        parentId: 'parent-id',
        parentMessageId: 'parent-message'
      }
    })
    mocks.channelIdToPathString.mockReturnValue(null)
    const state = open()
    await flushPromises()

    expect(state.view).toBe('main')
    expect(mocks.changePrimaryViewToThread).toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test.each([undefined, null, ''])(
    'rejects a non-thread response (%s)',
    async parentMessageId => {
      mocks.getChannel.mockResolvedValue({
        data: { id: threadId, parentMessageId }
      })
      open()
      await flushPromises()

      expect(mocks.changePrimaryViewToThread).not.toHaveBeenCalled()
      expect(mocks.replace).toHaveBeenCalledWith({
        path: '/channels/general',
        query: mocks.route['query']
      })
    }
  )

  test('shows not found when the channel request fails', async () => {
    mocks.getChannel.mockRejectedValue(new Error('not found'))
    const state = open()
    await flushPromises()

    expect(mocks.changePrimaryViewToThread).not.toHaveBeenCalled()
    expect(state.view).toBe('not-found')
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test('does not request a channel for a non-UUID suffix', async () => {
    mocks.route['params'] = { channel: 'missing/channel' }
    open()
    await flushPromises()

    expect(mocks.getChannel).not.toHaveBeenCalled()
    expect(mocks.replace).toHaveBeenCalledWith({
      path: '/channels/general',
      query: mocks.route['query']
    })
  })

  test('ignores a response after navigating away', async () => {
    let resolve!: (value: unknown) => void
    mocks.getChannel.mockReturnValue(
      new Promise(r => {
        resolve = r
      })
    )
    open()
    await flushPromises()
    mocks.route['name'] = 'user'
    resolve({ data: { id: threadId, parentMessageId: 'parent-message' } })
    await flushPromises()

    expect(mocks.changePrimaryViewToThread).not.toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
  })
  const deferred = <T>() => {
    let resolve!: (value: T) => void
    let reject!: (error: Error) => void
    const promise = new Promise<T>((yes, no) => {
      resolve = yes
      reject = no
    })
    return { promise, resolve, reject }
  }

  test.each(['success', 'failure'])(
    'ignores a stale thread %s after opening a normal channel',
    async outcome => {
      const request = deferred<unknown>()
      mocks.getChannel.mockReturnValue(request.promise)
      const state = open()
      await flushPromises()
      mocks.channelPathStringToId.mockReturnValue('destination')
      mocks.route['params'] = { channel: 'general' }
      await flushPromises()
      mocks.closeNav.mockClear()
      if (outcome === 'failure') request.reject(new Error('offline'))
      else
        request.resolve({ data: { id: threadId, parentMessageId: 'message' } })
      await flushPromises()
      expect(state.view).toBe('main')
      expect(mocks.changePrimaryViewToThread).not.toHaveBeenCalled()
      expect(mocks.closeNav).not.toHaveBeenCalled()
    }
  )

  test('does not revive an old request when navigating A to B to A', async () => {
    const first = deferred<unknown>()
    const latest = deferred<unknown>()
    mocks.getChannel
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(latest.promise)
    const originalParams = mocks.route['params']
    const state = open()
    await flushPromises()
    mocks.channelPathStringToId.mockReturnValue('destination')
    mocks.route['params'] = { channel: 'general' }
    await flushPromises()
    mocks.channelPathStringToId.mockReturnValue(null)
    mocks.route['params'] = originalParams
    await flushPromises()
    first.reject(new Error('old failure'))
    await flushPromises()
    expect(state.view).toBe('main')
    latest.resolve({ data: { id: threadId, parentMessageId: 'message' } })
    await flushPromises()
    expect(mocks.changePrimaryViewToThread).toHaveBeenCalledTimes(1)
  })

  test('does not open a file modal when its metadata arrives after navigation', async () => {
    const request = deferred<unknown>()
    mocks.route['name'] = 'file'
    mocks.route['params'] = { id: 'old-file' }
    mocks.fetchFileMetaData.mockReturnValue(request.promise)
    const state = open()
    await flushPromises()
    mocks.route['name'] = 'channel'
    mocks.channelPathStringToId.mockReturnValue('destination')
    mocks.route['params'] = { channel: 'general' }
    await flushPromises()
    request.resolve({ channelId: 'old-channel' })
    await flushPromises()
    expect(state.view).toBe('main')
    expect(mocks.replace).not.toHaveBeenCalled()
    expect(mocks.getChannel).not.toHaveBeenCalled()
  })

  test('does not apply a delayed background view or modal after navigation', async () => {
    const request = deferred<unknown>()
    mocks.route['name'] = 'file'
    mocks.route['params'] = { id: 'old-file' }
    mocks.fetchFileMetaData.mockResolvedValue({ channelId: 'old-thread' })
    mocks.getChannel.mockReturnValue(request.promise)
    open()
    await flushPromises()
    expect(mocks.getChannel).toHaveBeenCalledWith('old-thread')
    mocks.channelPathStringToId.mockReturnValue('destination')
    mocks.route['name'] = 'channel'
    mocks.route['params'] = { channel: 'general' }
    await flushPromises()
    request.resolve({ type: 'thread', channelId: 'old-thread' })
    await flushPromises()
    expect(mocks.changePrimaryViewToThread).not.toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  test('keeps a file closed while normalizing a thread URL', async () => {
    const request = deferred<unknown>()
    mocks.route['query'] = { file: 'file-id' }
    mocks.fetchFileMetaData.mockResolvedValue({ channelId: threadId })
    mocks.getChannel.mockReturnValue(request.promise)
    mocks.channelIdToPathString.mockReturnValue('parent')

    open()
    await flushPromises()
    expect(mocks.syncFileModal).toHaveBeenLastCalledWith('file-id')

    mocks.route['query'] = {}
    mocks.route['hash'] = '#latest'
    await flushPromises()
    expect(mocks.syncFileModal).toHaveBeenLastCalledWith(undefined)

    request.resolve({
      data: { id: threadId, parentId: 'parent-id', parentMessageId }
    })
    await flushPromises()

    expect(mocks.getChannel).toHaveBeenCalledTimes(1)
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
      path: `/channels/parent/${threadId}`,
      query: {},
      hash: '#latest'
    })
  })

  test('keeps a file opened while resolving a draft to an existing thread', async () => {
    const request = deferred<unknown>()
    mocks.channelPathStringToId.mockReturnValue('channel-id')
    mocks.channelIdToPathString.mockReturnValue('parent')
    mocks.route['query'] = { 'parent-message': parentMessageId }
    mocks.fetchMessage.mockReturnValue(request.promise)
    mocks.fetchFileMetaData.mockResolvedValue({ channelId: 'channel-id' })

    open()
    await flushPromises()

    mocks.route['query'] = {
      'parent-message': parentMessageId,
      file: 'file-id'
    }
    mocks.route['hash'] = '#latest'
    request.resolve({ channelId: 'channel-id', threadId })
    await flushPromises()

    expect(mocks.fetchMessage).toHaveBeenCalledTimes(1)
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
      path: `/channels/parent/${threadId}`,
      query: { file: 'file-id' },
      hash: '#latest'
    })
  })

  test('reuses the thread fetched for a direct file link', async () => {
    const channel = `parent/${threadId}`
    mocks.route['name'] = 'file'
    mocks.route['params'] = { id: 'file-id' }
    mocks.route['query'] = {}
    mocks.fetchFileMetaData.mockResolvedValue({ channelId: threadId })
    mocks.channelIdToLink.mockReturnValue(`/channels/${channel}`)
    mocks.channelIdToPathString.mockReturnValue('parent')
    mocks.getChannel.mockResolvedValue({
      data: { id: threadId, parentId: 'parent-id', parentMessageId }
    })

    open()
    await flushPromises()
    expect(mocks.replace).toHaveBeenCalledWith({
      path: `/channels/${channel}`,
      query: { file: 'file-id' },
      hash: undefined
    })

    expect(mocks.fetchThread).toHaveBeenCalledExactlyOnceWith(threadId, {
      force: true
    })

    mocks.route['name'] = 'channel'
    mocks.route['params'] = { channel }
    mocks.route['query'] = { file: 'file-id' }
    await flushPromises()

    expect(mocks.fetchThread).toHaveBeenLastCalledWith(threadId, {
      force: false
    })
    expect(mocks.changePrimaryViewToThread).toHaveBeenCalledTimes(1)
  })

  test('syncs a file query without reloading the thread', async () => {
    mocks.getChannel.mockResolvedValue({
      data: { id: threadId, parentMessageId }
    })
    mocks.fetchFileMetaData.mockResolvedValue({ channelId: threadId })
    open()
    await flushPromises()

    mocks.route['query'] = { message: 'entry-message', file: 'file-id' }
    await flushPromises()
    expect(mocks.syncFileModal).toHaveBeenLastCalledWith('file-id')

    mocks.route['query'] = { message: 'entry-message' }
    await flushPromises()
    expect(mocks.syncFileModal).toHaveBeenLastCalledWith(undefined)
    expect(mocks.getChannel).toHaveBeenCalledTimes(1)
  })

  test('ignores errors after the watcher is disposed', async () => {
    const request = deferred<unknown>()
    mocks.getChannel.mockReturnValue(request.promise)
    const state = open()
    await flushPromises()
    scope.stop()
    request.reject(new Error('offline'))
    await flushPromises()
    expect(state.view).toBe('none')
  })
})
