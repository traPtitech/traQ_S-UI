import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { AxiosHeaders } from 'axios'
import { IDBFactory } from 'fake-indexeddb'
import { createPinia, setActivePinia } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { useThreadsStore } from '/@/store/entities/threads'
import {
  threadDraftInputKey,
  useMessageInputStateStore
} from '/@/store/ui/messageInputStateStore'
import useThreadDraftSync from '/@/views/composables/useThreadDraftSync'

const parentId = '10000000-0000-4000-8000-000000000001'
const parentMessageId = '10000000-0000-4000-8000-000000000002'
const threadId = '10000000-0000-4000-8000-000000000003'
const unrelatedId = '10000000-0000-4000-8000-000000000004'
const inputKey = threadDraftInputKey(parentId, parentMessageId)
const emitter = wsListener as typeof wsListener & {
  emit(type: 'THREAD_CREATED', body: { id: string }): void
  emit(type: 'reconnect'): void
}
const fetchMessage = vi.fn()
const channelsMap = ref(new Map())
const primaryView = ref<{ type: string; parentMessageId?: string }>({
  type: 'channel'
})

vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ fetchMessage })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ primaryView })
}))

const channelResponse = (id: string) => ({
  data: {
    id,
    name: 'remote name',
    parentId,
    parentMessageId: id === threadId ? parentMessageId : unrelatedId,
    creatorId: 'creator',
    archived: false,
    force: false,
    topic: '',
    children: []
  },
  status: 200,
  statusText: 'OK',
  headers: new AxiosHeaders(),
  config: { headers: new AxiosHeaders() }
})

const mountSync = () => {
  let sync: (() => void) | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        sync = useThreadDraftSync()
        return () => null
      }
    })
  )
  return { wrapper, sync: () => sync?.() }
}

let store: ReturnType<typeof useMessageInputStateStore>
let mounted: ReturnType<typeof mountSync>

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  wsListener.all.clear()
  const pinia = createPinia()
  setActivePinia(pinia)
  useThreadsStore(pinia)
  store = useMessageInputStateStore(pinia)
  await store.restoringPromise
  primaryView.value = { type: 'channel' }
  fetchMessage.mockReset()
  vi.spyOn(apis, 'getChannel').mockImplementation(async id =>
    channelResponse(id)
  )
  store.setStore(inputKey, { text: 'unfinished', attachments: [] })
  store.setThreadDraftName(parentMessageId, parentId, 'local name')
  mounted = mountSync()
})

afterEach(() => {
  mounted.wrapper.unmount()
  wsListener.all.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('moves only the matching saved draft on a creation event', async () => {
  expect(wsListener.all.get('THREAD_CREATED')).toHaveLength(1)
  emitter.emit('THREAD_CREATED', { id: unrelatedId })
  await flushPromises()
  expect(useThreadsStore().threadsMap.value.has(unrelatedId)).toBe(false)
  expect(store.getStore(inputKey)?.text).toBe('unfinished')

  emitter.emit('THREAD_CREATED', { id: threadId })
  await flushPromises()
  expect(store.threadDrafts.value.size).toBe(0)
  expect(store.inputChannels.value).toEqual([
    [threadId, { text: 'unfinished', attachments: [] }]
  ])
  expect(useThreadsStore().threadsMap.value.get(threadId)?.name).toBe(
    'remote name'
  )
  expect(primaryView.value.type).toBe('channel')
  expect(fetchMessage).not.toHaveBeenCalled()

  vi.mocked(apis.getChannel).mockClear()
  emitter.emit('THREAD_CREATED', { id: unrelatedId })
  await flushPromises()
  expect(apis.getChannel).not.toHaveBeenCalled()
})

test('finds threads created while the app was closed or disconnected', async () => {
  fetchMessage.mockResolvedValueOnce({ channelId: parentId, threadId })
  mounted.sync()
  await flushPromises()
  expect(store.getStore(inputKey)).toBeUndefined()
  expect(store.getStore(threadId)?.text).toBe('unfinished')

  store.setStore(inputKey, { text: 'later draft', attachments: [] })
  useThreadsStore().threadsMap.value.clear()
  fetchMessage.mockResolvedValueOnce({ channelId: parentId, threadId })
  emitter.emit('reconnect')
  await flushPromises()
  expect(store.getStore(inputKey)).toBeUndefined()
  expect(store.getStore(threadId)?.text).toBe('unfinished\n\nlater draft')
  expect(fetchMessage).toHaveBeenNthCalledWith(2, {
    messageId: parentMessageId,
    ignoreCache: true
  })
})

test('leaves the open draft to the editor and waits for pending sends after leaving it', async () => {
  primaryView.value = { type: 'thread-draft', parentMessageId }
  emitter.emit('THREAD_CREATED', { id: threadId })
  await flushPromises()
  expect(store.getStore(inputKey)?.text).toBe('unfinished')

  const finishPosting = store.startPosting(inputKey)
  expect(store.startPosting(inputKey)).toBeUndefined()
  primaryView.value = { type: 'channel' }
  await flushPromises()
  expect(store.getStore(threadId)).toBeUndefined()

  finishPosting?.()
  await flushPromises()
  expect(store.getStore(threadId)?.text).toBe('unfinished')
  expect(store.getStore(inputKey)).toBeUndefined()
})

test('does not turn an already sent message into a reply draft', async () => {
  const finishPosting = store.startPosting(inputKey)
  emitter.emit('THREAD_CREATED', { id: threadId })
  await flushPromises()

  store.clearStore(inputKey)
  finishPosting?.()
  await flushPromises()
  expect(store.hasInputChannel.value).toBe(false)
})
