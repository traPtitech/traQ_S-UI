import type { Message } from '@traptitech/traq'

import { KeepAlive, h, nextTick, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import useChannelMessageFetcher from '/@/components/Main/MainView/ChannelView/ChannelViewContent/composables/useChannelMessageFetcher'
import LegacyMessagesScroller from '/@/components/Main/MainView/MessagesScroller/legacy/LegacyMessagesScroller.vue'
import { wsListener } from '/@/lib/websocket'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'

const { getMessages, readThrough, onMessage, onSocket, render } = vi.hoisted(
  () => ({
    getMessages: vi.fn(),
    readThrough: vi.fn(),
    onMessage: vi.fn(),
    onSocket: vi.fn(),
    render: vi.fn()
  })
)

vi.mock('vue-router', () => ({ useRoute: () => ({ name: 'channel' }) }))
vi.mock('/@/router', () => ({ isMessageScrollerRoute: () => true }))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ lastScrollPosition: ref(0) })
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: () => ({ stampsMapFetched: ref(true) })
}))
vi.mock('/@/lib/apis', () => ({ default: { getMessages } }))
vi.mock('/@/lib/websocket', () => ({
  wsListener: {
    on: onSocket,
    off: vi.fn(),
    get waitingForPing() {
      return false
    }
  }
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

const mountFetcher = async (prefetch?: string, entryMessageId?: string) => {
  const pinia = createPinia()
  if (prefetch) await useChannelMessagesCache(pinia).prefetchLatest(prefetch)

  const active = ref(true)
  let fetcher: ReturnType<typeof useChannelMessageFetcher> | undefined
  const view = {
    setup() {
      const current = useChannelMessageFetcher(
        { channelId: 'channel', entryMessageId },
        { fetchLimit: ref(2), waitHeightResolved: Promise.resolve() }
      )

      fetcher = current

      return () =>
        h(
          LegacyMessagesScroller,
          {
            messageIds: current.messageIds.value,
            isReachedLatest: current.isReachedLatest.value,
            isReachedEnd: current.isReachedEnd.value,
            isLoading: current.isLoading.value,
            lastLoadingDirection: current.lastLoadingDirection.value,
            onLatestVisible: (id: string | undefined) => {
              current.visibleId.value = id
            }
          },
          {
            default: ({ messageId }: { messageId: string }) =>
              h('div', { 'data-message': messageId })
          }
        )
    }
  }

  const wrapper = mount(
    {
      render: () => h(KeepAlive, () => (active.value ? h(view) : null))
    },
    { global: { plugins: [pinia] } }
  )
  onTestFinished(() => wrapper.unmount())
  if (!fetcher) throw new Error('Missing fetcher')

  const scroller = wrapper.get<HTMLElement>(
    '[data-testid="legacy-messages-scroll"]'
  ).element
  Object.defineProperties(scroller, {
    clientHeight: { value: 100 },
    scrollHeight: {
      get: () => scroller.querySelectorAll('[data-message]').length * 100
    }
  })

  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const row = this.closest('[data-message-id]')
      if (!row) return new DOMRect(0, 0, 100, 100)

      const index = Array.from(
        scroller.querySelectorAll('[data-message-id]')
      ).indexOf(row)

      return new DOMRect(0, index * 100 - scroller.scrollTop, 100, 100)
    })
  onTestFinished(() => bounds.mockRestore())

  await flushPromises()

  return { fetcher, active, scroller }
}

it('再訪時はキャッシュを仮表示し、最新ページを表示してから既読にする', async () => {
  const latest = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockResolvedValueOnce(page(['b', 'a'], false))
    .mockReturnValueOnce(latest.promise)
  unread.value.set('channel', {
    oldestMessageId: 'c',
    updatedAt: messages.get('f')?.createdAt
  })

  const { fetcher, scroller } = await mountFetcher('channel')
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])
  expect(fetcher.isSynchronized.value).toBe(false)
  expect(readThrough).not.toHaveBeenCalled()

  scroller.scrollTop = 0
  latest.resolve(page(['f', 'e', 'd', 'c'], true))
  await flushPromises()

  expect(getMessages.mock.calls[1]?.slice(3, 7)).toEqual([
    undefined,
    undefined,
    false,
    'desc'
  ])
  expect(fetcher.messageIds.value).toEqual(['e', 'f'])
  expect(scroller.scrollTop).toBe(100)
  expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('f'))
  expect(fetcher.visibleId.value).toBe('f')
})

it('再検証が失敗してもキャッシュを既読にせず、接続時に最新ページを再取得する', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => error.mockRestore())
  getMessages
    .mockResolvedValueOnce(page(['b', 'a'], false))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(['c', 'b'], true))
  unread.value.set('channel', {
    oldestMessageId: 'b',
    updatedAt: messages.get('b')?.createdAt
  })

  const { fetcher } = await mountFetcher('channel')
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])
  expect(fetcher.isSynchronized.value).toBe(false)
  expect(readThrough).not.toHaveBeenCalled()

  const ready = onSocket.mock.calls.find(([type]) => type === 'ready')?.[1]
  await ready()
  await flushPromises()
  expect(getMessages.mock.calls[2]?.[6]).toBe('desc')
  expect(fetcher.messageIds.value).toEqual(['b', 'c'])
  expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('c'))
})

it('非表示中の削除・編集を新着がなくても反映する', async () => {
  const edited = { ...messages.get('b'), content: 'edited' }
  getMessages
    .mockResolvedValueOnce(page(['b', 'a'], false))
    .mockResolvedValueOnce({ data: [edited], headers: {} })

  const { fetcher } = await mountFetcher('channel')
  expect(fetcher.messageIds.value).toEqual(['b'])
  expect(messages.get('b')).toEqual(edited)
})

it('初回取得中に ready が届き、補完が0件でも次の新着に追従する', async () => {
  const latest = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockReturnValueOnce(latest.promise)
    .mockResolvedValueOnce(page([], false))
  const { fetcher, scroller } = await mountFetcher()
  const ready = onSocket.mock.calls.find(([type]) => type === 'ready')?.[1]
  ready()
  latest.resolve(page(['b', 'a'], false))
  await flushPromises()

  expect(getMessages).toHaveBeenCalledTimes(2)
  expect(getMessages.mock.calls[1]?.[3]).toBe(messages.get('b')?.createdAt)
  const receive = onMessage.mock.calls.find(
    ([type]) => type === 'addMessage'
  )?.[1]
  receive({ message: messages.get('c') })
  await flushPromises()
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
  expect(scroller.scrollTop).toBe(200)
})

it('過去ログを読んでいる間は補完した新着へ移動せず、末尾が見えるまで既読にしない', async () => {
  getMessages
    .mockResolvedValueOnce(page(['b', 'a'], false))
    .mockResolvedValueOnce(page(['c'], false))
  const { fetcher, scroller } = await mountFetcher()
  scroller.scrollTop = 0
  scroller.dispatchEvent(new Event('scroll'))
  unread.value.set('channel', {
    oldestMessageId: 'c',
    updatedAt: messages.get('c')?.createdAt
  })

  await fetcher.loadNewMessages()
  await flushPromises()
  expect(scroller.scrollTop).toBe(0)
  expect(readThrough).not.toHaveBeenCalled()

  scroller.scrollTop = 200
  scroller.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() =>
    expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('c'))
  )
})

it('別チャンネルの先読みと表示先の取得を独立して扱う', async () => {
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['c'], false))

  const { fetcher } = await mountFetcher('other')
  expect(getMessages.mock.calls.map(([channelId]) => channelId)).toEqual([
    'other',
    'channel'
  ])
  expect(fetcher.messageIds.value).toEqual(['c'])
})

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
  messages.delete(id)
  for (const [type, listener] of onMessage.mock.calls) {
    if (type === 'deleteMessage') listener(id)
  }
}

const socketEvents = () => {
  const open = onSocket.mock.calls.find(([type]) => type === 'open')?.[1]
  const ready = onSocket.mock.calls.find(([type]) => type === 'ready')?.[1]
  const receive = onMessage.mock.calls.find(
    ([type]) => type === 'addMessage'
  )?.[1]

  return {
    connect: () => {
      open()
      return ready()
    },
    post: (id: string) => receive({ message: messages.get(id) })
  }
}

it('初回取得の失敗後は新着で最新ページを取り直し、確定まで仮表示を既読にしない', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => error.mockRestore())
  const retry = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(retry.promise)
  unread.value.set('channel', {
    oldestMessageId: 'a',
    updatedAt: messages.get('a')?.createdAt
  })

  const { fetcher } = await mountFetcher('channel')
  const { post } = socketEvents()
  expect(fetcher.latestState.value).toBe('initialFailed')
  expect(fetcher.messageIds.value).toEqual(['a'])
  expect(readThrough).not.toHaveBeenCalled()

  post('c')
  await flushPromises()
  post('d')
  await flushPromises()

  expect(fetcher.latestState.value).toBe('initial')
  expect(getMessages).toHaveBeenCalledTimes(3)
  expect(getMessages.mock.calls[2]?.slice(3, 7)).toEqual([
    undefined,
    undefined,
    false,
    'desc'
  ])
  expect(fetcher.messageIds.value).toEqual(['a'])
  expect(readThrough).not.toHaveBeenCalled()

  retry.resolve(page(['c', 'b'], true))
  await flushPromises()

  expect(fetcher.latestState.value).toBe('reached')
  expect(fetcher.messageIds.value).toEqual(['b', 'c', 'd'])
  expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('d'))
})

it('初回取得中の新着はリクエストを増やさず、取得後に反映する', async () => {
  const first = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages.mockReturnValueOnce(first.promise)

  const { fetcher } = await mountFetcher()
  socketEvents().post('b')
  await flushPromises()
  expect(fetcher.latestState.value).toBe('initial')
  expect(getMessages).toHaveBeenCalledTimes(1)

  first.resolve(page(['a'], false))
  await flushPromises()
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])
  expect(getMessages).toHaveBeenCalledTimes(1)
})

it('リンクから開いた過去ログは新着が届いても最新ページに置き換えない', async () => {
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['c'], true))

  const { fetcher } = await mountFetcher(undefined, 'b')
  socketEvents().post('d')
  await flushPromises()

  expect(fetcher.latestState.value).toBe('hasNewer')
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
  expect(getMessages).toHaveBeenCalledTimes(2)
})

it('補完失敗後は新着をまとめて同じ位置から再取得し、描画準備まで既読を保留する', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => error.mockRestore())
  const retry = Promise.withResolvers<ReturnType<typeof page>>()
  const last = Promise.withResolvers<typeof rendered>()
  render.mockImplementation(message =>
    message.id === 'd' ? last.promise : rendered
  )
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(retry.promise)

  const { fetcher, scroller } = await mountFetcher()
  const { connect, post } = socketEvents()
  await connect()
  expect(fetcher.latestState.value).toBe('refreshFailed')
  expect(fetcher.isSynchronized.value).toBe(false)

  unread.value.set('channel', {
    oldestMessageId: 'b',
    updatedAt: messages.get('b')?.createdAt
  })
  post('c')
  post('d')
  await flushPromises()

  expect(getMessages.mock.calls.slice(1).map(call => call[3])).toEqual([
    messages.get('a')?.createdAt,
    messages.get('a')?.createdAt
  ])
  expect(fetcher.messageIds.value).toEqual(['a'])
  expect(readThrough).not.toHaveBeenCalled()

  retry.resolve(page(['b', 'c'], false))
  await flushPromises()
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
  expect(readThrough).not.toHaveBeenCalled()

  last.resolve(rendered)
  await flushPromises()
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c', 'd'])
  expect(fetcher.isSynchronized.value).toBe(true)
  expect(getMessages).toHaveBeenCalledTimes(3)
  scroller.scrollTop = 300
  scroller.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() =>
    expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('d'))
  )
})

it('補完中の新着による再試行も失敗したら、次の ready で補完する', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => error.mockRestore())
  const first = Promise.withResolvers<ReturnType<typeof page>>()
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(['b', 'c'], false))

  const { fetcher } = await mountFetcher()
  const { connect, post } = socketEvents()
  const loading = connect()
  post('c')
  await flushPromises()
  first.reject(new Error('offline'))
  await loading

  expect(getMessages).toHaveBeenCalledTimes(3)
  expect(fetcher.messageIds.value).toEqual(['a'])
  expect(fetcher.isSynchronized.value).toBe(false)

  await connect()
  expect(getMessages).toHaveBeenCalledTimes(4)
  expect(getMessages.mock.calls[3]?.[3]).toBe(messages.get('a')?.createdAt)
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
  expect(fetcher.isSynchronized.value).toBe(true)
})

it('過去ログの追加取得に失敗しても新着や ready で自動的に末尾へ進めない', async () => {
  const last = Promise.withResolvers<typeof rendered>()
  render.mockImplementation(message =>
    message.id === 'd' ? last.promise : rendered
  )
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['b', 'c'], true))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(['d'], false))

  const { fetcher } = await mountFetcher()
  const { connect, post } = socketEvents()
  await connect()
  await expect(fetcher.onLoadLatterMessagesRequest()).rejects.toThrow('offline')
  post('d')
  await connect()

  expect(fetcher.latestState.value).toBe('hasNewer')
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
  expect(getMessages).toHaveBeenCalledTimes(3)

  const loading = fetcher.onLoadLatterMessagesRequest()
  await flushPromises()
  post('e')
  last.resolve(rendered)
  await loading
  await flushPromises()
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c', 'd', 'e'])
})

it('接続直後に開いたチャンネルは初回表示を進め、補完まで新着と既読を保留する', async () => {
  const waiting = vi
    .spyOn(wsListener, 'waitingForPing', 'get')
    .mockReturnValue(true)
  onTestFinished(() => waiting.mockRestore())
  getMessages
    .mockResolvedValueOnce(page(['a'], false))
    .mockResolvedValueOnce(page(['b'], false))
  unread.value.set('channel', {
    oldestMessageId: 'a',
    updatedAt: messages.get('a')?.createdAt
  })

  const { fetcher } = await mountFetcher()
  const receive = onMessage.mock.calls.find(
    ([type]) => type === 'addMessage'
  )?.[1]
  const ready = onSocket.mock.calls.find(([type]) => type === 'ready')?.[1]

  receive({ message: messages.get('c') })
  receive({ message: messages.get('d') })
  deleteMessage('d')
  await flushPromises()

  expect(fetcher.messageIds.value).toEqual(['a'])
  expect(readThrough).not.toHaveBeenCalled()

  await ready()
  await flushPromises()
  expect(getMessages.mock.calls[1]?.[3]).toBe(messages.get('a')?.createdAt)
  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c'])
})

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

  const { fetcher, scroller } = await mountFetcher()
  const loading = fetcher.onLoadFormerMessagesRequest()
  await flushPromises()

  const reconnect = onSocket.mock.calls.find(([type]) => type === 'ready')?.[1]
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
    false,
    'asc',
    { signal: expect.any(AbortSignal) }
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
  expect(readThrough).not.toHaveBeenCalled()
  scroller.scrollTop = 500
  scroller.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() =>
    expect(readThrough).toHaveBeenCalledExactlyOnceWith(messages.get('f'))
  )
})
