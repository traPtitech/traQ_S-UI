import { ref } from 'vue'
import { routeLocationKey, routerKey } from 'vue-router'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import {
  mockThreadParentMessages,
  mockThreads
} from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/threadList.fixtures'
import MessageElement from '/@/components/Main/MainView/MessageElement/MessageElement.vue'
import type { WebSocketEvent } from '/@/lib/websocket/events'
import { useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'

const { getMessages, getChannel, queryMessages } = vi.hoisted(() => ({
  getMessages: vi.fn(),
  getChannel: vi.fn(),
  queryMessages: vi.fn()
}))

const wsListener = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')
  return mitt<WebSocketEvent>()
})

vi.mock('/@/lib/websocket', () => ({ wsListener }))
vi.mock(import('/@/lib/apis'), async importOriginal => {
  const original = await importOriginal()
  vi.spyOn(original.default, 'getMessages').mockImplementation(getMessages)
  vi.spyOn(original.default, 'getChannel').mockImplementation(getChannel)
  vi.spyOn(original.default, 'queryMessages').mockImplementation(queryMessages)
  return original
})
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({
    channelIdToLink: (id: string) => '/channels/general/' + id
  })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: false })
}))
vi.mock('/@/composables/message/useEmbeddings', () => ({
  default: () => ({
    embeddingsState: { quoteMessageIds: [], fileIds: [], externalUrls: [] }
  })
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: ref('me') })
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({ unreadChannelsMap: ref(new Map()) })
}))

enableAutoUnmount(afterEach)
afterEach(() => {
  wsListener.all.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const setup = () => {
  const [thread] = mockThreads
  const [parent] = mockThreadParentMessages
  if (!thread || !parent) throw new Error('Missing thread fixture')

  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  useThreadsStore(pinia)
  const messages = useMessagesStore(pinia)
  messages.extendMessagesMap([{ ...parent, threadId: null }])

  return { pinia, messages, thread, parent }
}

test('attaches a new thread to a rendered parent and reports only the additional height', async () => {
  const { pinia, parent, thread } = setup()
  let resize!: () => void
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        resize = () => this.callback([{ target } as ResizeObserverEntry], this)
      }
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  getChannel.mockResolvedValue({
    data: { ...thread, parentId: parent.channelId }
  })
  getMessages.mockResolvedValue({ data: [] })
  const push = vi.fn()
  const element = mount(MessageElement, {
    props: { messageId: parent.id, showThreadButton: true },
    global: {
      plugins: [boolAttr, pinia],
      provide: {
        [routerKey]: { push },
        [routeLocationKey]: { path: '/channels/general' }
      },
      stubs: {
        ClickOutside: { inheritAttrs: false, template: '<slot />' },
        MessageTools: true,
        MessageContents: true,
        MessageStampList: true
      }
    }
  })

  const tools = element.getComponent({ name: 'MessageTools' })
  expect(tools.props('showThreadButton')).toBe(true)
  expect(element.find('button').exists()).toBe(false)

  const bounds = vi.spyOn(element.get('div').element, 'getBoundingClientRect')
  bounds.mockReturnValue(new DOMRect(0, 0, 280, 60))
  wsListener.emit('THREAD_CREATED', thread)
  await flushPromises()

  expect(tools.props('showThreadButton')).toBe(false)
  expect(element.get('button').text()).toBe(thread.name)

  bounds.mockReturnValue(new DOMRect(0, 0, 280, 112))
  resize()
  expect(element.emitted('changeHeight')?.[0]?.[0]).toMatchObject({
    id: parent.id,
    heightDiff: 52
  })

  await element.get('button').trigger('click')
  expect(push).toHaveBeenCalledWith('/channels/general/' + thread.id)
})

test('checks the parent channel and preserves the link across late message responses', () => {
  const { messages, parent, thread } = setup()

  wsListener.emit('THREAD_CREATED', { ...thread, parentChannelId: 'other' })
  expect(messages.messagesMap.value.get(parent.id)?.threadId).toBeNull()

  wsListener.emit('THREAD_UPDATED', thread)
  messages.extendMessagesMap([{ ...parent, threadId: null }])
  expect(messages.messagesMap.value.get(parent.id)?.threadId).toBe(thread.id)
})

test('keeps creation events received during the initial page request', async () => {
  const { messages, parent, thread } = setup()
  messages.messagesMap.value.clear()
  getMessages.mockResolvedValueOnce({ data: [{ ...parent, threadId: null }] })

  const page = messages.fetchChannelMessages(parent.channelId)
  wsListener.emit('THREAD_CREATED', thread)
  await page

  expect(messages.messagesMap.value.get(parent.id)?.threadId).toBe(thread.id)
  expect(wsListener.all.get('THREAD_CREATED')).toHaveLength(1)
})

test('recovers missed thread links in batches without overwriting newer message content', async () => {
  const { messages, parent, thread } = setup()
  const others = Array.from({ length: 200 }, (_, i) => ({
    ...parent,
    id: String(i),
    threadId: null
  }))
  messages.extendMessagesMap([...others, { ...parent, id: 'linked' }])
  queryMessages.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({
    data: [{ ...parent, content: 'old' }]
  })

  await messages.syncMessageThreads(
    [...messages.messagesMap.value.keys()].reverse()
  )

  expect(queryMessages).toHaveBeenCalledTimes(2)
  expect(queryMessages).toHaveBeenLastCalledWith({ messageIds: [parent.id] })
  expect(messages.messagesMap.value.get(parent.id)).toMatchObject({
    threadId: thread.id,
    content: parent.content
  })
})
