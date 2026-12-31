import type { Message } from '@traptitech/traq'

import { KeepAlive, h, nextTick, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import useChannelMessageFetcher from '/@/components/Main/MainView/ChannelView/ChannelViewContent/composables/useChannelMessageFetcher'

const { getMessages, readThrough, onMessage, onSocket, render } = vi.hoisted(
  () => ({
    getMessages: vi.fn(),
    readThrough: vi.fn(),
    onMessage: vi.fn(),
    onSocket: vi.fn(),
    render: vi.fn()
  })
)

vi.mock('/@/lib/apis', () => ({ default: { getMessages } }))
vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: onSocket, off: vi.fn() }
}))
vi.mock('/@/composables/useWindowForeground', () => ({
  useWindowForeground: () => ref(true)
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({
    unreadChannelsMapFetched: ref(true),
    unreadChannelsMap: unread,
    refreshUnreadChannel: vi.fn(),
    readThrough
  })
}))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: onMessage, off: vi.fn() },
  useMessagesStore: () => ({
    messagesMap: { value: messages },
    extendMessagesMap: (incoming: Message[]) => {
      for (const message of incoming) {
        messages.set(message.id, message)
      }
    },
    fetchMessage: async ({ messageId }: { messageId: string }) =>
      messages.get(messageId),
    createMessageOwner: () => ({ add: vi.fn(), dispose: vi.fn() })
  })
}))
vi.mock('@tanstack/vue-query', () => ({ useQueryClient: () => ({}) }))
vi.mock('/@/queries/messageResources', () => ({}))
vi.mock('/@/lib/markdown/renderMessage', () => ({ renderMessage: render }))

const fixtures = new Map(
  ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => [
    id,
    {
      id,
      channelId: 'channel',
      createdAt: '2026-01-01T00:00:00.00000' + index + 'Z'
    }
  ])
)
let messages = new Map(fixtures)
const unread = ref(new Map())
const rendered = { fileIds: [], externalUrls: [], quoteMessageIds: [] }
const page = (ids: string[], hasMore: boolean) => ({
  data: ids.map(id => messages.get(id)),
  headers: { 'x-traq-more': String(hasMore) }
})

beforeEach(() => {
  vi.clearAllMocks()
  getMessages.mockReset()
  render.mockReturnValue(rendered)
  messages = new Map(fixtures)
  unread.value.clear()
})

const mountFetcher = async () => {
  const active = ref(true)
  let fetcher: ReturnType<typeof useChannelMessageFetcher> | undefined
  const view = {
    setup() {
      fetcher = useChannelMessageFetcher(
        { channelId: 'channel' },
        { fetchLimit: ref(2), waitHeightResolved: Promise.resolve() }
      )

      return () => null
    }
  }

  const wrapper = mount(
    {
      render: () => h(KeepAlive, () => (active.value ? h(view) : null))
    },
    { global: { plugins: [createPinia()] } }
  )
  onTestFinished(() => wrapper.unmount())
  if (!fetcher) throw new Error('Missing fetcher')

  await flushPromises()

  return { fetcher, active }
}

it('過去ログの取得中に画面へ戻ると、取得完了後に一度だけ新着を取得する', async () => {
  const former = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockResolvedValueOnce(page(['b'], true))
    .mockReturnValueOnce(former.promise)
    .mockResolvedValueOnce(page(['c'], false))

  const { fetcher, active } = await mountFetcher()
  expect(getMessages).toHaveBeenCalledTimes(1)

  const loading = fetcher.onLoadFormerMessagesRequest()
  await flushPromises()
  active.value = false
  await nextTick()
  active.value = true
  await flushPromises()

  expect(getMessages).toHaveBeenCalledTimes(2)

  former.resolve(page(['a'], false))
  await loading
  await flushPromises()

  expect(getMessages).toHaveBeenCalledTimes(3)
  expect(getMessages.mock.calls.at(-1)?.[3]).toBe(messages.get('b')?.createdAt)
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
})

const deleteMessage = (id: string) => {
  const remove = onMessage.mock.calls.find(
    ([type]) => type === 'deleteMessage'
  )?.[1]
  messages.delete(id)
  remove(id)
}

it('最新ページの応答前に削除された投稿を一覧とキャッシュから除外する', async () => {
  const latest = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['b', 'c'], true))
    .mockReturnValueOnce(latest.promise)

  const { fetcher } = await mountFetcher()
  await fetcher.loadNewMessages()

  const jumping = fetcher.loadLatestMessages()
  await flushPromises()

  const response = page(['d', 'c'], true)
  deleteMessage('c')
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])

  latest.resolve(response)
  await jumping

  expect(messages.has('c')).toBe(false)
  expect(fetcher.messageIds.value).toEqual(['d'])
})

it('最新ページの描画準備中に末尾が削除されたら、残った投稿まで既読にする', async () => {
  const latest = Promise.withResolvers<typeof rendered>()
  render.mockImplementation(message =>
    message.id === 'f' ? latest.promise : rendered
  )
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['b', 'c'], true))
    .mockResolvedValueOnce(page(['f', 'e'], true))

  const { fetcher } = await mountFetcher()
  await fetcher.loadNewMessages()
  unread.value.set('channel', {
    oldestMessageId: 'e',
    updatedAt: messages.get('e')?.createdAt
  })

  const jumping = fetcher.loadLatestMessages()
  await flushPromises()

  deleteMessage('f')
  latest.resolve(rendered)
  await jumping
  await flushPromises()

  expect(fetcher.messageIds.value).toEqual(['e'])
  expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('e'))
})

it('再接続後に新着が先に届いても、切断中の投稿をすべて反映してから既読にする', async () => {
  const former = Promise.withResolvers<ReturnType<typeof page>>()
  const lastPage = Promise.withResolvers<typeof rendered>()
  render.mockImplementation(message =>
    message.id === 'e' ? lastPage.promise : rendered
  )
  getMessages
    .mockResolvedValueOnce(page(['b'], true))
    .mockReturnValueOnce(former.promise)
    .mockResolvedValueOnce(page(['c', 'd'], true))
    .mockResolvedValueOnce(page(['e', 'f'], false))

  const { fetcher } = await mountFetcher()
  const loading = fetcher.onLoadFormerMessagesRequest()
  await flushPromises()

  const reconnect = onSocket.mock.calls.find(
    ([type]) => type === 'reconnect'
  )?.[1]
  const receive = onMessage.mock.calls.find(
    ([type]) => type === 'addMessage'
  )?.[1]
  reconnect()
  unread.value.set('channel', {
    oldestMessageId: 'c',
    updatedAt: messages.get('e')?.createdAt
  })
  receive({ message: messages.get('f') })
  await flushPromises()

  expect(fetcher.messageIds.value).toEqual(['b', 'f'])
  expect(readThrough).not.toHaveBeenCalled()

  former.resolve(page(['a'], false))
  await loading
  await flushPromises()

  expect(getMessages).toHaveBeenLastCalledWith(
    'channel',
    2,
    undefined,
    messages.get('b')?.createdAt,
    undefined,
    undefined,
    'asc'
  )
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c', 'd', 'f'])
  expect(readThrough).not.toHaveBeenCalled()

  const finalLoad = fetcher.onLoadLatterMessagesRequest()
  await flushPromises()
  expect(getMessages.mock.calls.at(-1)?.[3]).toBe(messages.get('d')?.createdAt)
  expect(readThrough).not.toHaveBeenCalled()

  lastPage.resolve(rendered)
  await finalLoad
  await flushPromises()

  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('f'))
})
