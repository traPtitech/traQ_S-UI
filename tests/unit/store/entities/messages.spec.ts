import type { Message } from '@traptitech/traq'

import { createPinia } from 'pinia'

import { messageMitt, useMessagesStore } from '/@/store/entities/messages'

const { getMessage, on } = vi.hoisted(() => ({
  getMessage: vi.fn(),
  on: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({ default: { getMessage } }))
vi.mock('/@/lib/websocket', () => ({ wsListener: { on } }))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: { value: 'me' } })
}))

const message = (id: string): Message => ({
  id,
  channelId: 'channel',
  userId: 'user',
  content: 'message',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  pinned: false,
  stamps: [],
  threadId: null
})

describe('messages store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('使用中の投稿を保護し、解放後に破棄した投稿は再取得する', async () => {
    const store = useMessagesStore(createPinia())
    const owner = store.createMessageOwner()
    owner.add('a')
    store.extendMessagesMap([message('a')])
    store.extendMessagesMap(
      Array.from({ length: 2500 }, (_, i) => message(String(i)))
    )

    expect(store.messagesMap.value.size).toBe(2001)
    expect(store.messagesMap.value.has('a')).toBe(true)
    owner.dispose()
    expect(store.messagesMap.value.size).toBe(2000)

    getMessage.mockResolvedValueOnce({ data: message('0') })
    await store.fetchMessage({ messageId: '0' })
    expect(getMessage).toHaveBeenCalledExactlyOnceWith('0')
    expect(store.messagesMap.value.size).toBe(2000)
  })

  it('本文が同じ間は描画結果のキーを維持し、ピンやスタンプは更新する', () => {
    const store = useMessagesStore(createPinia())
    store.extendMessagesMap([message('a')])
    const original = store.messagesMap.value.get('a')
    const stamp = {
      userId: 'user',
      stampId: 'stamp',
      count: 1,
      createdAt: message('a').createdAt,
      updatedAt: message('a').updatedAt
    }

    store.extendMessagesMap([
      { ...message('a'), pinned: true, stamps: [stamp] }
    ])
    expect(store.messagesMap.value.get('a')).toBe(original)
    expect(original?.pinned).toBe(true)
    expect(original?.stamps).toEqual([stamp])

    store.extendMessagesMap([{ ...message('a'), content: 'edited' }])
    expect(store.messagesMap.value.get('a')).not.toBe(original)
    expect(store.messagesMap.value.get('a')?.content).toBe('edited')
  })

  it('同時取得の途中で削除されたメッセージを復活させない', async () => {
    const store = useMessagesStore(createPinia())
    const deferred = Promise.withResolvers<{ data: Message }>()
    getMessage.mockReturnValueOnce(deferred.promise)
    const first = store.fetchMessage({ messageId: 'a' })
    const second = store.fetchMessage({ messageId: 'a' })
    const listener = on.mock.calls.find(
      ([event]) => event === 'MESSAGE_DELETED'
    )?.[1]
    listener({ id: 'a' })
    deferred.resolve({ data: message('a') })
    await Promise.all([first, second])

    expect(getMessage).toHaveBeenCalledOnce()
    expect(store.messagesMap.value.has('a')).toBe(false)
  })

  it('更新前の遅れた応答で新しい投稿を上書きしない', async () => {
    const store = useMessagesStore(createPinia())
    const deferred = Promise.withResolvers<{ data: Message }>()
    const updated = { ...message('a'), content: 'edited' }
    getMessage
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValueOnce({ data: updated })
    const first = store.fetchMessage({ messageId: 'a' })
    await store.fetchMessage({ messageId: 'a', ignoreCache: true })
    deferred.resolve({ data: message('a') })
    expect(await first).toEqual(updated)

    expect(store.messagesMap.value.get('a')).toEqual(updated)
  })
})

it('reports the reception sequence when a new message cannot be loaded', async () => {
  on.mockClear()
  const store = useMessagesStore(createPinia())
  const created = on.mock.calls.find(
    ([event]) => event === 'MESSAGE_CREATED'
  )?.[1]
  const failed = vi.fn()
  messageMitt.on('messageUnavailable', failed)
  try {
    getMessage.mockRejectedValueOnce(new Error('offline'))
    await created({ id: 'failed' })
    expect(failed).toHaveBeenCalledExactlyOnceWith({
      id: 'failed',
      sequence: store.getCreationSequence()
    })
  } finally {
    messageMitt.off('messageUnavailable', failed)
  }
})
