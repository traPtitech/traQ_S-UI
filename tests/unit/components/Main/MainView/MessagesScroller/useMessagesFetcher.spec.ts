import { effectScope, ref } from 'vue'

import useMessageFetcher from '/@/components/Main/MainView/MessagesScroller/composables/useMessagesFetcher'
import { renderMessage } from '/@/lib/markdown/renderMessage'

const { messages } = vi.hoisted(() => ({
  messages: new Map(
    ['a', 'b'].map((id, index) => [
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

it('描画準備が逆順に完了してもチャンネルの末尾を最新の投稿に保つ', async () => {
  const scope = effectScope()
  const rendered = {
    content: '',
    fileIds: [],
    quoteMessageIds: [],
    externalUrls: []
  }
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
