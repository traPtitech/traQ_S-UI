import { createPinia, disposePinia } from 'pinia'
import { onTestFinished } from 'vitest'

import type { TimelineState } from '/@/lib/timeline/timeline'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'

const { messages, getMessages, wsListener, messageMitt } = await vi.hoisted(
  async () => {
    const { default: mitt } = await import('mitt')
    return {
      messages: new Map<string, { channelId: string }>(),
      getMessages: vi.fn(),
      wsListener: mitt<Record<string, unknown>>(),
      messageMitt: mitt<{ deleteMessage: string }>()
    }
  }
)

vi.mock('/@/lib/apis', () => ({ default: { getMessages } }))
vi.mock('/@/lib/websocket', () => ({ wsListener }))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt,
  useMessagesStore: () => ({
    messagesMap: { value: messages },
    extendMessagesMap: (incoming: { id: string; channelId: string }[]) => {
      for (const message of incoming) messages.set(message.id, message)
    }
  })
}))

const setup = () => {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  return useChannelMessagesCache(pinia)
}

const response = (...ids: string[]) => ({
  data: ids.map(id => ({ id, channelId: 'a' })),
  headers: {}
})

const state = (ids: string[]): TimelineState => ({
  ids,
  hasOlder: false,
  hasNewer: false,
  synchronized: true,
  loading: null,
  failed: null
})

describe('channel messages cache', () => {
  beforeEach(() => {
    messages.clear()
    getMessages.mockReset()
  })

  it('先読みを待たずに最新ページを取得し、先読みの結果は仮表示に使う', async () => {
    const cache = setup()
    const pending = Promise.withResolvers<ReturnType<typeof response>>()
    const latest = Promise.withResolvers<ReturnType<typeof response>>()
    getMessages
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(latest.promise)
    const prefetch = cache.prefetchLatest('a')
    const preview = vi.fn()
    const first = cache.openLatest('a', preview)
    const otherPreview = vi.fn()
    const second = cache.openLatest('a', otherPreview)
    await Promise.resolve()
    expect(getMessages).toHaveBeenCalledTimes(2)

    pending.resolve(response('2', '1'))
    await prefetch
    expect(preview).toHaveBeenCalledExactlyOnceWith({
      ids: ['1', '2'],
      hasOlder: false
    })

    expect(otherPreview).toHaveBeenCalledExactlyOnceWith({
      ids: ['1', '2'],
      hasOlder: false
    })

    const edited = { id: '2', channelId: 'a', content: 'edited' }
    latest.resolve({ data: [edited], headers: {} })
    expect((await first).messages).toEqual([edited])
    expect(await second).toEqual(await first)
    await cache.prefetchLatest('a')
    expect(getMessages).toHaveBeenCalledTimes(2)
    expect(cache.restore('a')?.ids).toEqual(['2'])
    expect(messages.get('2')).toEqual(edited)
  })

  it('先読みが後から完了しても表示・本文・キャッシュを巻き戻さない', async () => {
    const cache = setup()
    const pending = Promise.withResolvers<ReturnType<typeof response>>()
    const edited = { id: '2', channelId: 'a', content: 'edited' }
    getMessages
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: [edited], headers: {} })
    const prefetch = cache.prefetchLatest('a')
    const preview = vi.fn()
    await cache.openLatest('a', preview)

    pending.resolve(response('2', '1'))
    await prefetch
    expect(preview).not.toHaveBeenCalled()
    expect(messages.has('1')).toBe(false)
    expect(messages.get('2')).toEqual(edited)
    expect(cache.restore('a')?.ids).toEqual(['2'])
  })

  it('別チャンネルからすぐ戻った場合も以前の取得を同期済みと扱わない', async () => {
    const cache = setup()
    const pending = Promise.withResolvers<ReturnType<typeof response>>()
    const latest = Promise.withResolvers<ReturnType<typeof response>>()
    getMessages
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(response())
      .mockReturnValueOnce(latest.promise)
    const first = cache.openLatest('a')
    await cache.openLatest('b')
    const preview = vi.fn()
    const reopened = cache.openLatest('a', preview)

    pending.resolve(response('29'))
    await first
    expect(preview).toHaveBeenCalledExactlyOnceWith({
      ids: ['29'],
      hasOlder: false
    })
    expect(getMessages.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'a'])

    latest.resolve(response('30', '29'))
    expect((await reopened).messages.map(m => m.id)).toEqual(['29', '30'])
    expect(cache.restore('a')?.ids).toEqual(['29', '30'])
  })

  it('通常取得が重なっても通信は一度で、明示的な再取得はキャッシュを更新する', async () => {
    const cache = setup()
    getMessages
      .mockResolvedValueOnce(response('1'))
      .mockResolvedValueOnce(response('2'))
    await Promise.all([cache.openLatest('a'), cache.openLatest('a')])
    expect(getMessages).toHaveBeenCalledOnce()

    await cache.openLatest('a')
    expect(cache.restore('a')?.ids).toEqual(['2'])
    expect(getMessages).toHaveBeenCalledTimes(2)
  })

  it('先読みの失敗は表示開始時の取得に影響しない', async () => {
    const cache = setup()
    getMessages
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response('1'))
    await Promise.all([
      cache.prefetchLatest('a'),
      cache.openLatest('a'),
      cache.openLatest('a')
    ])
    expect(getMessages).toHaveBeenCalledTimes(2)
    expect(cache.restore('a')?.ids).toEqual(['1'])
  })

  it('取得中に削除された投稿を復元しない', async () => {
    const cache = setup()
    const latest = Promise.withResolvers<ReturnType<typeof response>>()
    getMessages
      .mockResolvedValueOnce(response('2', '1'))
      .mockReturnValueOnce(latest.promise)
    const prefetch = cache.prefetchLatest('a')
    const preview = vi.fn()
    const loading = cache.openLatest('a', preview)
    messageMitt.emit('deleteMessage', '2')
    await prefetch
    expect(preview).toHaveBeenCalledExactlyOnceWith({
      ids: ['1'],
      hasOlder: false
    })

    latest.resolve(response('2', '1'))
    expect((await loading).messages.map(m => m.id)).toEqual(['1'])
    expect(messages.has('2')).toBe(false)
    expect(cache.restore('a')?.ids).toEqual(['1'])
  })

  it('セッション終了後に完了した先読みが次の取得結果を上書きしない', async () => {
    const cache = setup()
    const pending = Promise.withResolvers<ReturnType<typeof response>>()
    getMessages
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(response('2'))
    const prefetch = cache.prefetchLatest('a')
    wsListener.emit('reset', undefined)
    expect(getMessages.mock.calls[0]?.[7].signal.aborted).toBe(true)
    await cache.openLatest('a')
    pending.resolve(response('1'))
    await prefetch

    expect(messages.has('1')).toBe(false)
    expect(cache.restore('a')?.ids).toEqual(['2'])
  })

  it('チャンネル削除で先読みと表示中のリクエストを両方中断する', async () => {
    const cache = setup()
    const pending = Promise.withResolvers<ReturnType<typeof response>>()
    getMessages.mockReturnValue(pending.promise)
    const prefetch = cache.prefetchLatest('a')
    const preview = vi.fn()
    const loading = cache.openLatest('a', preview)
    await Promise.resolve()
    wsListener.emit('CHANNEL_DELETED', { id: 'a' })

    await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    await prefetch
    expect(getMessages.mock.calls.map(call => call[7].signal.aborted)).toEqual([
      true,
      true
    ])
    pending.resolve(response('1'))
    await pending.promise
    expect(preview).not.toHaveBeenCalled()
    expect(cache.restore('a')).toBeUndefined()
    expect(messages.size).toBe(0)
  })

  it('再接続やチャンネル削除を跨いだキャッシュは使わない', async () => {
    const cache = setup()
    getMessages
      .mockResolvedValueOnce(response('1'))
      .mockResolvedValueOnce(response('2'))
    await cache.prefetchLatest('a')
    wsListener.emit('reconnect', undefined)
    expect(cache.restore('a')).toBeUndefined()

    await cache.openLatest('a')
    expect(cache.restore('a')?.ids).toEqual(['2'])
    wsListener.emit('CHANNEL_DELETED', { id: 'a' })
    expect(cache.restore('a')).toBeUndefined()
  })

  it('ログアウト後は以前のスナップショットを復元しない', () => {
    const snapshots = setup()
    messages.set('1', { channelId: 'a' })
    snapshots.remember('a', state(['1']))
    wsListener.emit('reset', undefined)
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('末尾の30件だけを復元し、途中の投稿が回収されたら利用しない', () => {
    const snapshots = setup()
    const ids = Array.from({ length: 50 }, (_, i) => String(i))
    for (const id of ids) messages.set(id, { channelId: 'a' })

    snapshots.remember('a', state(ids))
    expect(snapshots.restore('a')).toEqual({
      ids: ids.slice(-30),
      hasOlder: true
    })
    messages.delete('25')
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('未同期の表示や過去ログの途中で最新ページを上書きしない', () => {
    const snapshots = setup()
    messages.set('1', { channelId: 'a' })
    snapshots.remember('a', state(['1']))
    snapshots.remember('a', { ...state([]), hasNewer: true })
    snapshots.remember('a', { ...state([]), synchronized: false })
    expect(snapshots.restore('a')?.ids).toEqual(['1'])

    snapshots.remember('a', state([]))
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('30チャンネルを超えたら最後の利用が最も古いものを破棄する', () => {
    const snapshots = setup()

    for (let i = 0; i < 30; i++) {
      const id = String(i)
      messages.set(id, { channelId: id })
      snapshots.remember(id, state([id]))
    }

    snapshots.restore('0')
    snapshots.remember('30', state(['30']))
    expect(snapshots.restore('0')?.ids).toEqual(['0'])
    expect(snapshots.restore('1')).toBeUndefined()
  })
})
