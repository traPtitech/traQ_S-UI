import { type Ref, effectScope, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'

import useMessageFetcher from '/@/components/Main/MainView/MessagesScroller/composables/useMessagesFetcher'
import { renderMessage } from '/@/lib/markdown/renderMessage'

const { messages } = vi.hoisted(() => ({
  messages: new Map(
    ['a', 'b', 'c', 'd'].map((id, index) => [
      id,
      {
        id,
        createdAt: '2026-01-01T00:00:00.00000' + index + 'Z'
      }
    ])
  )
}))

vi.mock('@tanstack/vue-query', () => ({ useQueryClient: () => ({}) }))
vi.mock('/@/queries/messageResources', () => ({}))
vi.mock('/@/lib/markdown/renderMessage', () => ({ renderMessage: vi.fn() }))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({
    messagesMap: { value: messages },
    fetchMessage: async ({ messageId }: { messageId: string }) =>
      messages.get(messageId),
    createMessageOwner: () => ({ add: vi.fn(), dispose: vi.fn() })
  })
}))

const rendered = {
  content: '',
  fileIds: [],
  quoteMessageIds: [],
  externalUrls: []
}

it('描画準備が逆順に完了してもチャンネルの末尾を最新の投稿に保つ', async () => {
  const scope = effectScope()
  const first = Promise.withResolvers<typeof rendered>()
  vi.mocked(renderMessage).mockImplementation(message =>
    message.id === 'a' ? first.promise : rendered
  )

  try {
    const fetcher = scope.run(() =>
      useMessageFetcher(
        {},
        ref('channel'),
        async () => [],
        undefined,
        undefined
      )
    )
    if (!fetcher) throw new Error('Inactive scope')

    const pending = fetcher.addNewMessage('a', 'message')
    await fetcher.addNewMessage('b', 'message')
    expect(fetcher.messageIds.value).toEqual(['b'])

    first.resolve(rendered)
    await pending
    expect(fetcher.messageIds.value).toEqual(['a', 'b'])
  } finally {
    scope.stop()
  }
})

const startFormerLoad = (newMessageIds = ['b']) => {
  vi.mocked(renderMessage).mockReturnValue(rendered)

  const scope = effectScope()
  onTestFinished(() => scope.stop())

  const former = Promise.withResolvers<string[]>()
  const fetchLatterMessages = vi.fn(async (latest: Ref<boolean>) => {
    latest.value = true
    return newMessageIds
  })

  const fetcher = scope.run(() =>
    useMessageFetcher(
      {},
      ref('channel'),
      () => former.promise,
      fetchLatterMessages,
      undefined
    )
  )
  if (!fetcher) throw new Error('Inactive scope')

  fetcher.isReachedLatest.value = true
  const loading = fetcher.onLoadFormerMessagesRequest()

  return { fetcher, former, loading, fetchLatterMessages }
}

it('過去ページの読み込み中に再接続したら、読み込み後に新着を一度だけ取得する', async () => {
  const { fetcher, former, loading, fetchLatterMessages } = startFormerLoad()
  const first = fetcher.loadNewMessages()
  const second = fetcher.loadNewMessages()
  await flushPromises()

  expect(fetchLatterMessages).not.toHaveBeenCalled()

  former.resolve(['a'])
  await Promise.all([loading, first, second])

  expect(fetchLatterMessages).toHaveBeenCalledTimes(1)
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])
  expect(fetcher.isReachedLatest.value).toBe(true)
})

it('再接続の待機中に届いた新着と再取得した投稿を重複なく時系列順に並べる', async () => {
  const { fetcher, former, loading } = startFormerLoad(['c', 'd'])
  fetcher.messageIds.value = ['b']
  const refresh = fetcher.loadNewMessages()

  await fetcher.addNewMessage('d', 'message')
  expect(fetcher.messageIds.value).toEqual(['b', 'd'])

  former.resolve(['a'])
  await Promise.all([loading, refresh])

  expect(fetcher.messageIds.value).toEqual(['a', 'b', 'c', 'd'])
  expect(fetcher.isReachedLatest.value).toBe(true)
})

it('再接続後の取得を待つ間に同じチャンネルを開き直したら古い要求を破棄する', async () => {
  const { fetcher, former, loading, fetchLatterMessages } = startFormerLoad()
  const refresh = fetcher.loadNewMessages()

  fetcher.reset()
  fetcher.isReachedLatest.value = true
  former.resolve(['a'])
  await Promise.all([loading, refresh])

  expect(fetchLatterMessages).not.toHaveBeenCalled()
  expect(fetcher.messageIds.value).toEqual([])
  expect(fetcher.isSynchronized.value).toBe(true)
})

it('再取得に失敗したら、次の取得に成功するまで既読判定を保留する', async () => {
  const { fetcher, former, loading, fetchLatterMessages } = startFormerLoad()
  former.resolve(['a'])
  await loading

  fetchLatterMessages.mockRejectedValueOnce(new Error('offline'))
  await expect(fetcher.loadNewMessages()).rejects.toThrow('offline')
  expect(fetcher.isSynchronized.value).toBe(false)

  await fetcher.onLoadLatterMessagesRequest()
  expect(fetcher.isSynchronized.value).toBe(true)
  expect(fetcher.messageIds.value).toEqual(['a', 'b'])
})
