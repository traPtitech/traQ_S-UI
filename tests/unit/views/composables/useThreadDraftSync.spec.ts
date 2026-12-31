import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { IDBFactory } from 'fake-indexeddb'
import { createPinia, setActivePinia } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import type { ThreadCreatedEvent } from '/@/lib/websocket/events'
import { useThreadsStore } from '/@/store/entities/threads'
import {
  threadDraftInputKey,
  useMessageInputStateStore
} from '/@/store/ui/messageInputStateStore'
import useThreadDraftSync from '/@/views/composables/useThreadDraftSync'

import { createThreadDetail } from '../../mocks/thread'

const parentId = '10000000-0000-4000-8000-000000000001'
const parentMessageId = '10000000-0000-4000-8000-000000000002'
const threadId = '10000000-0000-4000-8000-000000000003'
const unrelatedId = '10000000-0000-4000-8000-000000000004'
const inputKey = threadDraftInputKey(parentId, parentMessageId)
const emitter = wsListener as typeof wsListener & {
  emit(type: 'THREAD_CREATED', body: ThreadCreatedEvent): void
  emit(type: 'reconnect'): void
}
const fetchMessage = vi.fn()
const channelsMap = ref(new Map())

const primaryView = ref<
  | { type: 'channel' }
  | { type: 'thread'; channelId: string }
  | { type: 'thread-draft'; parentMessageId: string }
>({ type: 'channel' })

vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ fetchMessage })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ primaryView })
}))

const created = { id: threadId, parentChannelId: parentId, parentMessageId }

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
  vi.spyOn(apis, 'getChannel')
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
  emitter.emit('THREAD_CREATED', { ...created, parentMessageId: unrelatedId })
  emitter.emit('THREAD_CREATED', { ...created, parentChannelId: unrelatedId })
  await flushPromises()
  expect(apis.getChannel).not.toHaveBeenCalled()
  expect(store.getStore(inputKey)?.text).toBe('unfinished')

  emitter.emit('THREAD_CREATED', created)
  await flushPromises()
  expect(store.threadDrafts.value.size).toBe(0)
  expect(store.inputChannels.value).toEqual([
    [threadId, { text: 'unfinished', attachments: [] }]
  ])
  expect(apis.getChannel).not.toHaveBeenCalled()
  expect(primaryView.value.type).toBe('channel')
  expect(fetchMessage).not.toHaveBeenCalled()

  emitter.emit('THREAD_CREATED', created)
  await flushPromises()
  expect(store.getStore(threadId)?.text).toBe('unfinished')
})

test('finds threads created while the app was closed or disconnected', async () => {
  fetchMessage.mockResolvedValueOnce({ channelId: parentId, threadId })
  mounted.sync()
  await flushPromises()
  expect(store.getStore(inputKey)).toBeUndefined()
  expect(store.getStore(threadId)?.text).toBe('unfinished')

  store.setStore(inputKey, { text: 'later draft', attachments: [] })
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

test.each(['view', 'detail'])(
  'recovers a draft with a deleted parent when the thread opens (%s first)',
  async first => {
    fetchMessage.mockRejectedValueOnce({ response: { status: 404 } })
    mounted.sync()
    await flushPromises()

    const openThread = () => {
      primaryView.value = { type: 'thread', channelId: threadId }
    }

    const loadDetail = () => {
      useThreadsStore().setThread(
        createThreadDetail({ id: threadId, parentId, parentMessageId })
      )
    }

    if (first === 'view') {
      openThread()
    } else {
      loadDetail()
    }

    await flushPromises()
    expect(store.getStore(inputKey)?.text).toBe('unfinished')

    if (first === 'view') {
      loadDetail()
    } else {
      openThread()
    }

    await flushPromises()
    expect(store.getStore(inputKey)).toBeUndefined()
    expect(store.getStore(threadId)?.text).toBe('unfinished')
    expect(fetchMessage).toHaveBeenCalledTimes(1)
    expect(apis.getChannel).not.toHaveBeenCalled()
  }
)

test('leaves the open draft to the editor and waits for pending sends after leaving it', async () => {
  primaryView.value = { type: 'thread-draft', parentMessageId }
  emitter.emit('THREAD_CREATED', created)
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
  emitter.emit('THREAD_CREATED', created)
  await flushPromises()

  store.clearStore(inputKey)
  finishPosting?.()
  await flushPromises()
  expect(store.hasInputChannel.value).toBe(false)
})
