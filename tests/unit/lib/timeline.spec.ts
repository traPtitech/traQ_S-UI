import type { Message } from '@traptitech/traq'

import { createEntityCache } from '/@/lib/cache/entityCache'
import {
  channelSource,
  clipsSource,
  fetchChannelPage
} from '/@/lib/timeline/sources'
import {
  type TimelinePage,
  type TimelineSnapshot,
  type TimelineSource,
  createTimeline
} from '/@/lib/timeline/timeline'

const { getClips, getMessages, getMessage } = vi.hoisted(() => ({
  getClips: vi.fn(),
  getMessages: vi.fn(),
  getMessage: vi.fn()
}))
vi.mock('/@/lib/apis', () => ({
  default: { getClips, getMessages, getMessage }
}))

const message = (id: number): Message => {
  const createdAt =
    '2026-01-01T00:00:00.' + String(123000 + id).padStart(6, '0') + 'Z'

  return {
    id: String(id),
    createdAt,
    updatedAt: createdAt,
    userId: 'user',
    channelId: 'channel',
    content: '',
    stamps: [],
    pinned: false,
    threadId: null
  }
}

const page = (...ids: number[]): TimelinePage => ({
  messages: ids.map(message),
  hasOlder: false,
  hasNewer: false
})

const setup = (
  source: Partial<TimelineSource> = {},
  limit?: number,
  maxInactive = 2000
) => {
  const messagesMap = new Map<string, Message>()
  const cache = createEntityCache(messagesMap, maxInactive)
  const extendMessagesMap = (messages: Message[]) => {
    for (const m of messages) cache.set(m.id, m)
  }
  const timeline = createTimeline(
    {
      order: 'message',
      maxPageSize: 90,
      initial: async () => ({ ...page(3, 4), hasOlder: true }),
      older: async () => page(1, 2),
      newer: async () => page(),
      ...source
    },
    { messagesMap, extendMessagesMap, createMessageOwner: cache.createOwner },
    { limit }
  )

  const append = (id: number) => {
    const m = message(id)
    cache.set(m.id, m)
    timeline.append(m)
  }

  return { timeline, append, messagesMap }
}

describe('message timeline', () => {
  it('再訪時はキャッシュを仮表示し、最新ページの編集・削除を反映する', async () => {
    const latest = Promise.withResolvers<TimelinePage>()
    const snapshot = { ids: ['1', '2'], hasOlder: false }
    const { timeline, messagesMap } = setup(
      channelSource('channel', (id, preview) => {
        expect(id).toBe('channel')
        preview?.(snapshot)
        return latest.promise
      })
    )
    for (const m of page(1, 2).messages) messagesMap.set(m.id, m)

    const loading = timeline.load('initial')
    expect(timeline.state.ids).toEqual(['1', '2'])
    expect(timeline.state.synchronized).toBe(false)

    const edited = { ...message(2), content: 'edited' }
    latest.resolve({ ...page(), messages: [edited, message(3)] })
    await loading

    expect(timeline.state.ids).toEqual(['2', '3'])
    expect(messagesMap.get('2')?.content).toBe('edited')
    expect(timeline.state.synchronized).toBe(true)
  })

  it('先読みの仮表示中の新着を、最新ページと重複なく反映する', async () => {
    const latest = Promise.withResolvers<TimelinePage>()
    let showPreview: ((snapshot: TimelineSnapshot) => void) | undefined
    const { timeline, messagesMap, append } = setup(
      channelSource('channel', (_, preview) => {
        showPreview = preview
        return latest.promise
      })
    )

    const loading = timeline.load('initial')
    messagesMap.set('29', message(29))
    showPreview?.({ ids: ['29'], hasOlder: false })
    append(30)
    append(31)
    expect(timeline.state.ids).toEqual(['29'])
    expect(timeline.state.synchronized).toBe(false)

    latest.resolve(page(29, 30))
    await loading
    expect(timeline.state.ids).toEqual(['29', '30', '31'])
    expect(timeline.state.synchronized).toBe(true)
  })

  it('反映待ちに削除された投稿を履歴に戻さない', async () => {
    const { timeline } = setup()
    await timeline.load('initial')

    const ready = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()

    const loading = timeline.load('older', 10, () => {
      ready.resolve()
      return resume.promise
    })

    await ready.promise
    expect(timeline.state.ids).toEqual(['3', '4'])

    timeline.remove('1')
    resume.resolve()
    await loading

    expect(timeline.state.ids).toEqual(['2', '3', '4'])
  })

  it('最新への移動で反映待ちのページを破棄する', async () => {
    const { timeline } = setup()
    await timeline.load('initial')

    const ready = Promise.withResolvers<void>()

    const loading = timeline.load(
      'older',
      10,
      signal =>
        new Promise<void>(resolve => {
          signal.addEventListener('abort', () => resolve(), { once: true })
          ready.resolve()
        })
    )

    await ready.promise
    await timeline.load('latest')
    await loading

    expect(timeline.state.ids).toEqual(['3', '4'])
  })

  it('再接続後の補完に失敗したら次の新着で欠落区間を再取得する', async () => {
    const newer = vi
      .fn()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(page(5))
    const { timeline, append } = setup({ newer })

    await timeline.load('initial')
    await timeline.reconnect()
    expect(timeline.state.failed).toBe('newer')

    append(6)
    append(7)
    await vi.waitFor(() =>
      expect(timeline.state.ids).toEqual(['3', '4', '5', '6', '7'])
    )
    expect(newer).toHaveBeenCalledTimes(2)
    expect(timeline.state.failed).toBeNull()
    expect(timeline.state.hasNewer).toBe(false)
  })

  it('復元した投稿を再取得中も保持し、削除と新着をサーバーの応答に反映する', async () => {
    const snapshot = { ids: ['1', '2', '3'], hasOlder: true }
    const { timeline, messagesMap, append } = setup(
      {
        initial: async (_, __, preview) => {
          preview?.(snapshot)
          return page(3, 4)
        }
      },
      600,
      0
    )
    for (const item of page(1, 2, 3).messages) messagesMap.set(item.id, item)

    const pending = timeline.load('initial')
    expect(timeline.state.ids).toEqual(snapshot.ids)
    expect(timeline.state.synchronized).toBe(false)
    timeline.remove('3')
    append(5)
    await pending

    expect(timeline.state.ids).toEqual(['4', '5'])
    expect(timeline.state.synchronized).toBe(true)
    expect([...messagesMap.keys()]).toEqual(['4', '5'])
    timeline.dispose()
    expect(messagesMap.size).toBe(0)
  })

  it('再取得失敗時は未同期のまま再接続で最新ページを照合する', async () => {
    const initial = vi
      .fn()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(page(3, 4))
    const snapshot = { ids: ['3', '4'], hasOlder: true }
    const { timeline } = setup({
      initial: (_, __, preview) => {
        preview?.(snapshot)
        return initial()
      }
    })

    await timeline.load('initial')
    expect(timeline.state.synchronized).toBe(false)
    expect(timeline.state.failed).toBe('initial')
    expect(timeline.state.ids).toBe(snapshot.ids)

    await timeline.reconnect()
    expect(initial).toHaveBeenCalledTimes(2)
    expect(timeline.state.synchronized).toBe(true)
    expect(timeline.state.hasOlder).toBe(false)
    expect(timeline.state.ids).toBe(snapshot.ids)
  })

  it('リンク前後は各30件、追加取得は両端の投稿時刻から指定件数を取得する', async () => {
    getMessage.mockResolvedValue({ data: message(100) })
    const headers = { 'x-traq-more': 'true' }
    getMessages
      .mockResolvedValueOnce({ data: [message(99)], headers })
      .mockResolvedValueOnce({ data: [message(101)], headers })
      .mockResolvedValueOnce({ data: [message(98)], headers })
      .mockResolvedValueOnce({ data: [message(102)], headers })
      .mockResolvedValueOnce({ data: [message(103)], headers })

    const fetchLatest = vi.fn(() =>
      fetchChannelPage(
        'channel',
        'desc',
        undefined,
        new AbortController().signal
      )
    )
    const { timeline } = setup(channelSource('channel', fetchLatest, '100'))
    await timeline.load('initial')
    await timeline.load('older', 70)
    await timeline.load('newer', 90)
    expect(fetchLatest).not.toHaveBeenCalled()
    await timeline.load('latest')
    expect(fetchLatest).toHaveBeenCalledWith('channel')

    expect(
      getMessages.mock.calls.map(([, limit, , since, until]) => [
        limit,
        since,
        until
      ])
    ).toEqual([
      [30, undefined, message(100).createdAt],
      [30, message(100).createdAt, undefined],
      [70, undefined, message(99).createdAt],
      [90, message(101).createdAt, undefined],
      [30, undefined, undefined]
    ])
  })

  it('追加取得の件数を変えても保持上限を600件に保つ', async () => {
    const { timeline } = setup({
      initial: async () => ({ ...page(1000), hasOlder: true }),
      older: async (cursor, _, count) => ({
        messages: Array.from({ length: count }, (_, i) =>
          message(Number(cursor.id) - count + i)
        ),
        hasOlder: true,
        hasNewer: false
      })
    })
    await timeline.load('initial')

    for (const size of [30, 60, 90, 90, 90, 90, 90, 90]) {
      await timeline.load('older', size)
    }

    expect(timeline.state.ids).toHaveLength(600)
    expect(timeline.state.ids[0]).toBe('370')
    expect(timeline.state.ids.at(-1)).toBe('969')
    expect(timeline.state.hasNewer).toBe(true)
  })

  it('過去の取得中も新着を失わず、同一ミリ秒内の投稿を時系列順に保つ', async () => {
    const deferred = Promise.withResolvers<TimelinePage>()
    const older = vi.fn(() => deferred.promise)
    const { timeline, append } = setup({ older })
    await timeline.load('initial')
    const pending = timeline.load('older')
    await timeline.load('older')
    append(6)
    append(5)
    append(5)
    deferred.resolve(page(1, 2, 3))
    await pending
    expect(older).toHaveBeenCalledExactlyOnceWith(
      { id: '3', createdAt: message(3).createdAt, offset: 1 },
      expect.any(AbortSignal),
      30
    )
    expect(timeline.state.ids).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('過去ログ取得中の新着でカーソルが押し出されても履歴を連続して取得できる', async () => {
    const { timeline, append } = setup(
      {
        older: async () => page(2),
        newer: async () => page(4, 5)
      },
      2
    )
    await timeline.load('initial')

    const pending = timeline.load('older')
    append(5)
    await pending

    expect(timeline.state.ids).toEqual(['2', '3'])
    expect(timeline.state.hasNewer).toBe(true)
    await timeline.load('newer')
    expect(timeline.state.ids).toEqual(['4', '5'])
  })

  it('再接続後は連続した取得範囲の末尾から順に更新する', async () => {
    const newer = vi
      .fn()
      .mockResolvedValueOnce({ ...page(5, 6), hasNewer: true })
      .mockResolvedValueOnce(page(7, 8))
    const { timeline, append } = setup({ newer })
    await timeline.load('initial')
    const reconnect = timeline.reconnect()
    append(8)
    await reconnect
    expect(timeline.state.ids).toEqual(['3', '4', '5', '6'])
    expect(timeline.state.hasNewer).toBe(true)
    await timeline.load('newer')
    expect(newer.mock.calls.map(call => call[0].createdAt)).toEqual([
      message(4).createdAt,
      message(6).createdAt
    ])
    expect(timeline.state.ids).toEqual(['3', '4', '5', '6', '7', '8'])
    expect(timeline.state.hasNewer).toBe(false)
  })

  it('過去の取得中に再接続しても新着で補完の開始位置を進めない', async () => {
    const deferred = Promise.withResolvers<TimelinePage>()
    const newer = vi.fn(async () => page(5, 6))
    const { timeline, append } = setup({ older: () => deferred.promise, newer })
    await timeline.load('initial')
    const pending = timeline.load('older')
    await timeline.reconnect()
    append(7)
    deferred.resolve(page(1, 2))
    await pending

    expect(newer).toHaveBeenCalledExactlyOnceWith(
      { id: '4', createdAt: message(4).createdAt, offset: 0 },
      expect.any(AbortSignal),
      30
    )
    expect(timeline.state.ids).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  })

  it('移動前の結果をキャッシュにも反映しない', async () => {
    const deferred = Promise.withResolvers<TimelinePage>()
    const initial = vi.fn((_signal: AbortSignal) => deferred.promise)
    const { timeline, messagesMap } = setup({ initial })
    const pending = timeline.load('initial')
    timeline.dispose()
    deferred.resolve(page(1))
    await pending
    expect(initial.mock.calls[0]?.[0].aborted).toBe(true)
    expect(messagesMap.size).toBe(0)
    expect(timeline.state.synchronized).toBe(false)
  })

  it('失敗後に同じカーソルで再試行できる', async () => {
    const older = vi
      .fn()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(page(1, 2))
    const { timeline } = setup({ older })
    await timeline.load('initial')
    await timeline.load('older')
    expect(timeline.state.loading).toBeNull()
    expect(timeline.state.failed).toBe('older')
    await timeline.load('older')
    expect(timeline.state.failed).toBeNull()
    expect(timeline.state.ids).toEqual(['1', '2', '3', '4'])
    expect(older.mock.calls[0]?.[0]).toEqual(older.mock.calls[1]?.[0])
  })

  it('初回取得中の削除を保留中の新着にも反映する', async () => {
    const { timeline, append } = setup()
    const pending = timeline.load('initial')
    append(5)
    timeline.remove('3')
    timeline.remove('5')
    append(6)
    await pending
    expect(timeline.state.ids).toEqual(['4', '6'])
  })
  it('未使用枠がなくても両端を再取得でき、利用を終えたページは解放される', async () => {
    const newer = vi.fn(async () => page(3, 4))
    const { timeline, messagesMap } = setup({ newer }, 3, 0)
    await timeline.load('initial')
    await timeline.load('older')

    expect(timeline.state.ids).toEqual(['1', '2', '3'])
    expect(timeline.state.hasNewer).toBe(true)
    expect(messagesMap.has('4')).toBe(false)
    await timeline.load('newer')

    expect(newer).toHaveBeenCalledWith(
      { id: '3', createdAt: message(3).createdAt, offset: 1 },
      expect.any(AbortSignal),
      30
    )
    expect(timeline.state.ids).toEqual(['2', '3', '4'])
    expect(timeline.state.hasOlder).toBe(true)
    expect(messagesMap.size).toBe(3)
    timeline.dispose()
    expect(messagesMap.size).toBe(0)
  })

  it('新着を追従していても保持件数を制限し、閲覧中の先頭まで来たら新着を切り離す', async () => {
    const { timeline, append, messagesMap } = setup({}, 3, 1)
    await timeline.load('initial')
    timeline.setAnchor('4')
    append(5)
    append(6)
    append(7)
    append(8)

    expect(timeline.state.ids).toEqual(['4', '5', '6'])
    expect(timeline.state.hasNewer).toBe(true)
    expect(messagesMap.size).toBe(4)
    expect(messagesMap.has('4')).toBe(true)
  })

  it('過去の取得中でも最新ページに移動でき、遅れて返った履歴で上書きされない', async () => {
    const deferred = Promise.withResolvers<TimelinePage>()
    const older = vi.fn(() => deferred.promise)
    const initial = vi.fn(async (_signal: AbortSignal, latest: boolean) =>
      latest ? page(7, 8) : { ...page(3, 4), hasOlder: true, hasNewer: true }
    )
    const { timeline, messagesMap } = setup({ initial, older }, 3, 0)
    await timeline.load('initial')
    const pending = timeline.load('older')
    await timeline.load('latest')
    deferred.resolve(page(1, 2))
    await pending

    expect(timeline.state.ids).toEqual(['7', '8'])
    expect(messagesMap.size).toBe(2)
    expect(timeline.state.hasNewer).toBe(false)
  })
  it('新着が続いても保持範囲と未使用枠の合計を超えない', async () => {
    const { timeline, append, messagesMap } = setup()
    await timeline.load('initial')

    for (let i = 5; i <= 5000; i++) append(i)

    expect(timeline.state.ids).toHaveLength(600)
    expect(timeline.state.ids[0]).toBe('4401')
    expect(timeline.state.ids.at(-1)).toBe('5000')
    expect(messagesMap.size).toBe(2600)
    expect(timeline.state.ids.every(id => messagesMap.has(id))).toBe(true)
    timeline.dispose()
    expect(messagesMap.size).toBe(2000)
  })

  it('取得中に反対側へ移動したら表示中の行を残し、再度の取得を許可する', async () => {
    const { timeline } = setup({}, 3)
    await timeline.load('initial')
    const pending = timeline.load('older')
    timeline.setAnchor('4')
    await pending
    expect(timeline.state.ids).toEqual(['3', '4'])
    expect(timeline.state.hasOlder).toBe(true)
    timeline.setAnchor('3')
    await timeline.load('older')
    expect(timeline.state.ids).toEqual(['1', '2', '3'])
  })

  it('境界のクリップが消えた場合は最新ページから再試行する', async () => {
    const clips = Array.from({ length: 60 }, (_, i) => ({
      message: message(i + 1)
    }))
    getClips.mockImplementation(
      async (_folder: string, limit: number, offset: number) => ({
        data: clips.slice(offset, offset + limit),
        headers: { 'x-traq-more': String(offset + limit < clips.length) }
      })
    )

    const { timeline } = setup(clipsSource('folder'))
    await timeline.load('initial')
    clips.splice(29, 1)
    await timeline.load('older')

    expect(timeline.state.failed).toBe('latest')
    await timeline.load(timeline.state.failed ?? 'older')

    expect(timeline.state.failed).toBeNull()
    expect(timeline.state.ids[0]).toBe('31')
    await timeline.load('older')
    expect(timeline.state.ids).toHaveLength(59)
    expect(timeline.state.ids).not.toContain('30')
  })

  it.each([30, 170])(
    'クリップが%d件追加された場合に古い側の境界を探し直す',
    async added => {
      const clips = Array.from({ length: 60 }, (_, i) => ({
        message: message(i + 1)
      }))
      getClips.mockImplementation(
        async (_folder: string, limit: number, offset: number) => ({
          data: clips.slice(offset, offset + limit),
          headers: { 'x-traq-more': String(offset + limit < clips.length) }
        })
      )

      const { timeline } = setup(clipsSource('folder'))
      await timeline.load('initial')
      clips.unshift(
        ...Array.from({ length: added }, (_, i) => ({
          message: message(i + 61)
        }))
      )
      await timeline.load('older')

      // 200件の再取得でも末尾に境界が来る場合は最新ページから復帰する。
      if (added === 170) {
        expect(timeline.state.failed).toBe('latest')
        return
      }

      expect(timeline.state.failed).toBeNull()
      expect(timeline.state.ids).toEqual(
        Array.from({ length: 60 }, (_, i) => String(60 - i))
      )
      expect(timeline.state.hasOlder).toBe(false)
    }
  )

  it('クリップがちょうど1ページ分削除されても新しい側の取得を続けられる', async () => {
    const clips = Array.from({ length: 120 }, (_, i) => ({
      message: message(i + 1)
    }))
    getClips.mockImplementation(
      async (_folder: string, limit: number, offset: number) => ({
        data: clips.slice(offset, offset + limit),
        headers: { 'x-traq-more': String(offset + limit < clips.length) }
      })
    )

    const { timeline } = setup(clipsSource('folder'), 30)
    await timeline.load('initial')
    await timeline.load('older')
    await timeline.load('older')
    clips.splice(0, 30)
    await timeline.load('newer')

    expect(timeline.state.failed).toBeNull()
    expect(timeline.state.ids.at(-1)).toBe('31')
    expect(timeline.state.hasNewer).toBe(false)
  })

  it('クリップの削除で offset がずれてもクリップ順で双方向に入れ替える', async () => {
    const clips = Array.from({ length: 100 }, (_, i) => ({
      message: message(i + 1)
    }))
    getClips.mockImplementation(
      async (_folder: string, limit: number, offset: number) => ({
        data: clips.slice(offset, offset + limit),
        headers: { 'x-traq-more': String(offset + limit < clips.length) }
      })
    )

    const { timeline, messagesMap } = setup(clipsSource('folder'), 60, 0)
    await timeline.load('initial')
    await timeline.load('older', 90)
    expect(timeline.state.ids).toHaveLength(60)
    expect(timeline.state.ids.at(-1)).toBe('1')
    await timeline.load('older')
    expect(timeline.state.ids.at(-1)).toBe('31')
    clips.splice(0, 3)
    await timeline.load('older')
    expect(timeline.state.ids[0]).toBe('100')
    expect(timeline.state.hasOlder).toBe(false)
    await timeline.load('newer')
    await timeline.load('newer')
    expect(timeline.state.ids).toEqual(
      clips
        .slice(0, 60)
        .map(c => c.message.id)
        .reverse()
    )
    expect(timeline.state.hasNewer).toBe(false)
    expect(messagesMap.size).toBe(60)
  })
})
