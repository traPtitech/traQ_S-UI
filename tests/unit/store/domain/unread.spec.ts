import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import type { MessageReadEvent } from '/@/lib/websocket/events'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useUnreadStore } from '/@/store/domain/unread'

let creationSequence = 5
const {
  readChannel,
  getMyUnreadChannels,
  getMyChannelSubscriptions,
  on,
  onMessage
} = vi.hoisted(() => ({
  readChannel: vi.fn(),
  getMyUnreadChannels: vi.fn(),
  getMyChannelSubscriptions: vi.fn(),
  onMessage: vi.fn(),
  on: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: { readChannel, getMyUnreadChannels, getMyChannelSubscriptions }
}))
vi.mock('/@/lib/websocket', () => ({ wsListener: { on } }))
vi.mock('/@/lib/notification/notification', () => ({
  removeNotification: vi.fn()
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: { value: 'me' }, detail: { value: undefined } })
}))
vi.mock('/@/store/domain/viewStates', () => ({
  useViewStatesStore: () => ({
    monitoringChannels: { value: new Set() },
    onMonitoringChange: vi.fn(),
    waitForCurrentSync: () => Promise.resolve()
  })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    waitForChannelSync: () => Promise.resolve(),
    isChannelUpdating: () => false,
    channelsMap: { value: new Map([['public', {}]]) },
    dmChannelsMap: { value: new Map([['channel', {}]]) }
  })
}))
vi.mock('/@/composables/useWindowForeground', () => ({
  useWindowForeground: () => ({ value: true })
}))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: onMessage, off: vi.fn() },
  useMessagesStore: () => ({
    getCreationSequence: () => creationSequence,
    messagesMap: { value: new Map([['a', { ...a, channelId: 'channel' }]]) }
  })
}))

const a = { id: 'a', createdAt: '2026-01-01T00:00:00.000001Z' }
const b = { id: 'b', createdAt: '2026-01-01T00:00:00.000002Z' }
const unread = (first: typeof a) => ({
  channelId: 'channel',
  oldestMessageId: first.id,
  since: first.createdAt,
  updatedAt: first.createdAt,
  count: 1,
  noticeable: false
})

const messageHandler = (name: string) =>
  onMessage.mock.calls.find(([type]) => type === name)?.[1]

const add = (event: {
  sequence: number
  message: typeof a & { channelId: string; userId: string }
}) => {
  messageHandler('messageCreated')({
    id: event.message.id,
    sequence: event.sequence
  })
  return messageHandler('addMessage')({
    ...event,
    message: {
      ...event.message,
      content: 'hello',
      updatedAt: event.message.createdAt
    }
  })
}

const setup = () => {
  vi.clearAllMocks()
  readChannel.mockReset()
  creationSequence = 5
  const pinia = createPinia()
  useSubscriptionStore(pinia)
  const { unreadChannelsMap, readThrough, refreshUnreadChannel } =
    useUnreadStore(pinia)
  const receive: (event: MessageReadEvent) => Promise<void> =
    on.mock.calls.find(([type]) => type === 'MESSAGE_READ')?.[1]
  const channels = unreadChannelsMap.value
  channels.set('channel', unread(a))

  return { pinia, channels, readThrough, receive, refreshUnreadChannel }
}

describe('既読の境界', () => {
  it('未読一覧の取得前に受信した新着は本文の取得が遅れても二重加算しない', async () => {
    const { pinia } = setup()
    const store = useUnreadStore(pinia)
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(a)] })
    await store.ensureUnreadChannels()

    await add({
      sequence: 5,
      message: { ...a, channelId: 'channel', userId: 'other' }
    })
    expect(store.unreadChannelsMap.value.get('channel')?.count).toBe(1)

    await add({
      sequence: 6,
      message: { ...b, channelId: 'channel', userId: 'other' }
    })
    expect(store.unreadChannelsMap.value.get('channel')?.count).toBe(2)
  })

  it('新着の取得順によらず最古の投稿と最新の日時を保持する', async () => {
    const { channels, receive } = setup()
    channels.clear()

    for (const message of [b, { ...a, id: 'c' }, a]) {
      await add({
        sequence: ++creationSequence,
        message: { ...message, channelId: 'channel', userId: 'other' }
      })
    }

    expect(channels.get('channel')).toEqual({
      ...unread(a),
      updatedAt: b.createdAt,
      count: 3
    })

    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(b)] })
    await receive({ id: 'channel', until: { ...a, id: 'c' } })
    expect(channels.get('channel')).toEqual(unread(b))
  })

  it.each([
    { end: 'a', remaining: [unread(a)], reads: 1 },
    { end: 'a', remaining: [unread(b)], reads: 0 },
    { end: null, remaining: [], reads: 0 }
  ])(
    '末尾 $end と未読の不一致を照合する (既読送信 $reads 回)',
    async ({ end, remaining, reads }) => {
      const { pinia, channels } = setup()
      channels.set('channel', {
        ...unread(a),
        updatedAt: b.createdAt,
        count: 2
      })
      getMyUnreadChannels.mockResolvedValueOnce({ data: remaining })

      const wrapper = mount(
        {
          setup() {
            useTimelineReadState('channel', () =>
              end ? { type: 'visible', id: end } : { type: 'empty' }
            )
            return () => null
          }
        },
        { global: { plugins: [pinia] } }
      )

      await flushPromises()
      wrapper.unmount()

      expect(getMyUnreadChannels).toHaveBeenCalledTimes(1)
      expect(readChannel).toHaveBeenCalledTimes(reads)
      expect(channels.has('channel')).toBe(
        remaining[0]?.oldestMessageId === 'b'
      )
    }
  )

  it('最新の未読の削除を照合し、残った投稿まで既読にできる', async () => {
    const { channels, refreshUnreadChannel, readThrough } = setup()
    channels.set('channel', { ...unread(a), updatedAt: b.createdAt, count: 2 })
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(a)] })

    await refreshUnreadChannel('channel')
    expect(channels.get('channel')).toEqual(unread(a))
    await readThrough({ ...a, channelId: 'channel' })

    expect(channels.has('channel')).toBe(false)
  })

  it('削除の照合中に届いた新着は古い応答で消さない', async () => {
    const { channels, refreshUnreadChannel } = setup()
    getMyUnreadChannels.mockResolvedValueOnce({ data: [] })

    const refresh = refreshUnreadChannel('channel')
    channels.set('channel', unread(b))
    await refresh

    expect(channels.get('channel')).toEqual(unread(b))
  })

  it.each([true, false])('送信中の新着を残す (WS が先 = %s)', async wsFirst => {
    const { channels, readThrough, receive } = setup()
    const response = Promise.withResolvers<void>()
    readChannel.mockReturnValueOnce(response.promise)
    const sending = readThrough({ ...a, channelId: 'channel' })
    expect(readChannel).toHaveBeenCalledWith('channel', 'a')

    channels.set('channel', { ...unread(a), updatedAt: b.createdAt, count: 2 })
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(b)] })
    const event = { id: 'channel', until: a }
    if (wsFirst) await receive(event)
    response.resolve()
    await sending
    if (!wsFirst) await receive(event)

    expect(channels.get('channel')).toEqual(unread(b))
    expect(getMyUnreadChannels).toHaveBeenCalledTimes(1)
  })

  it('未読の再取得中に新着が届いたら既読分を再照合する', async () => {
    const { channels, receive } = setup()
    const c = '2026-01-01T00:00:00.000003Z'
    const remaining = { ...unread(b), updatedAt: c, count: 2 }
    const response = Promise.withResolvers<{
      data: ReturnType<typeof unread>[]
    }>()
    getMyUnreadChannels
      .mockReturnValueOnce(response.promise)
      .mockResolvedValueOnce({ data: [remaining] })

    channels.set('channel', { ...unread(a), updatedAt: b.createdAt, count: 2 })
    const reading = receive({ id: 'channel', until: a })
    channels.set('channel', { ...unread(a), updatedAt: c, count: 3 })
    response.resolve({ data: [unread(b)] })
    await reading

    expect(channels.get('channel')).toEqual(remaining)
    expect(getMyUnreadChannels).toHaveBeenCalledTimes(2)
  })

  it('再照合中に全件既読になったら古い未読を復元しない', async () => {
    const { channels, receive } = setup()
    channels.set('channel', { ...unread(a), updatedAt: b.createdAt, count: 2 })
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(b)] })

    const reading = receive({ id: 'channel', until: a })
    await receive({ id: 'channel' })
    await reading

    expect(channels.has('channel')).toBe(false)
    expect(getMyUnreadChannels).toHaveBeenCalledTimes(1)
  })

  it('同時刻の境界より後の ID を残し、全件既読で消す', async () => {
    const { channels, receive } = setup()
    channels.set('channel', unread({ ...a, id: 'b' }))
    await receive({ id: 'channel', until: a })
    expect(channels.has('channel')).toBe(true)
    await receive({ id: 'channel' })
    expect(channels.has('channel')).toBe(false)
  })
})

it.each([true, false])(
  '取得中に届いた投稿を一度だけ加算する (一覧に含まれる = %s)',
  async included => {
    const { pinia } = setup()
    const store = useUnreadStore(pinia)
    const response = Promise.withResolvers<{
      data: ReturnType<typeof unread>[]
    }>()
    getMyUnreadChannels.mockReturnValueOnce(response.promise)
    const loading = store.ensureUnreadChannels()

    await add({
      sequence: ++creationSequence,
      message: { ...b, channelId: 'channel', userId: 'other' }
    })
    const initial = { ...unread(a), count: 4 }
    const latest = { ...initial, count: 5, updatedAt: b.createdAt }
    response.resolve({ data: [included ? latest : initial] })
    await loading

    expect(store.unreadChannelsMap.value.get('channel')).toEqual(latest)
    expect(getMyUnreadChannels).toHaveBeenCalledOnce()
    for (const [event, reset] of on.mock.calls) if (event === 'reset') reset()
  }
)

it('初回同期中の既読を古い応答や遅れた本文で巻き戻さない', async () => {
  const { pinia, receive, channels } = setup()
  channels.clear()
  const store = useUnreadStore(pinia)
  getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(a)] })
  const loading = store.ensureUnreadChannels()
  creationSequence++
  await receive({ id: 'channel' })
  await loading
  await add({
    sequence: creationSequence,
    message: { ...a, channelId: 'channel', userId: 'other' }
  })
  expect(store.unreadChannelsMap.value.size).toBe(0)
  expect(getMyUnreadChannels).toHaveBeenCalledOnce()
})

it('同じ位置の既読は一覧が置き換わっても共有する', async () => {
  const { readThrough, channels } = setup()
  const response = Promise.withResolvers<void>()
  readChannel.mockReturnValueOnce(response.promise)
  const position = { ...a, channelId: 'channel' }
  const first = readThrough(position)
  channels.set('channel', unread(a))
  await readThrough(position)
  await readThrough({ ...b, channelId: 'channel' })
  response.resolve()
  await first
  expect(readChannel).toHaveBeenCalledOnce()
})

it('全件既読の直後に届いた新着は一覧に含まれていても残す', async () => {
  const { pinia, receive } = setup()
  const store = useUnreadStore(pinia)
  const response = Promise.withResolvers<{
    data: ReturnType<typeof unread>[]
  }>()
  getMyUnreadChannels.mockReturnValueOnce(response.promise)
  const loading = store.ensureUnreadChannels()
  await receive({ id: 'channel' })
  await add({
    sequence: ++creationSequence,
    message: { ...b, channelId: 'channel', userId: 'other' }
  })
  response.resolve({ data: [unread(b)] })
  await loading
  expect(store.unreadChannelsMap.value.get('channel')).toEqual(unread(b))
})

it('通知設定の取得が遅れても購読チャンネルの新着を取りこぼさない', async () => {
  const { pinia, channels } = setup()
  const incoming = add({
    sequence: ++creationSequence,
    message: { ...b, channelId: 'public', userId: 'other' }
  })
  await flushPromises()
  getMyChannelSubscriptions.mockResolvedValueOnce({
    data: [{ channelId: 'public', level: 1 }]
  })
  await useSubscriptionStore(pinia).ensureSubscriptions()
  await incoming
  expect(channels.get('public')?.count).toBe(1)
})

describe('未読同期と個別照合の競合', () => {
  const silenceExpectedErrors = () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    return log
  }

  it.each([
    { remaining: true, listFirst: true },
    { remaining: true, listFirst: false },
    { remaining: false, listFirst: true },
    { remaining: false, listFirst: false }
  ])(
    '後から開始した個別照合の結果を優先する (未読が残る = $remaining, 一覧が先に到着 = $listFirst)',
    async ({ remaining, listFirst }) => {
      const { pinia, refreshUnreadChannel } = setup()
      const store = useUnreadStore(pinia)
      const list = Promise.withResolvers<{
        data: ReturnType<typeof unread>[]
      }>()
      const detail = Promise.withResolvers<{
        data: ReturnType<typeof unread>[]
      }>()
      getMyUnreadChannels
        .mockReturnValueOnce(list.promise)
        .mockReturnValueOnce(detail.promise)
      const initial = store.ensureUnreadChannels()
      const lookup = refreshUnreadChannel('channel')
      const finishList = async () => {
        list.resolve({ data: [unread(a)] })
        await initial
      }

      if (listFirst) await finishList()
      detail.resolve({ data: remaining ? [unread(b)] : [] })
      await lookup
      if (!listFirst) await finishList()

      expect(store.unreadChannelsMap.value.get('channel')).toEqual(
        remaining ? unread(b) : undefined
      )
      expect(getMyUnreadChannels).toHaveBeenCalledTimes(2)
    }
  )

  it('個別照合の開始時点で受信済みだった投稿を本文の到着時に加算し直さない', async () => {
    const { channels, refreshUnreadChannel } = setup()
    creationSequence++
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(b)] })
    await refreshUnreadChannel('channel')
    await add({
      sequence: creationSequence,
      message: { ...b, channelId: 'channel', userId: 'other' }
    })
    expect(channels.get('channel')).toEqual(unread(b))
  })

  it('既読送信の失敗時は未読を維持し、同じ位置の再試行を許可する', async () => {
    const log = silenceExpectedErrors()
    const { channels, readThrough } = setup()
    readChannel
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(undefined)
    const target = { ...a, channelId: 'channel' }
    await readThrough(target)
    expect(log).toHaveBeenCalledOnce()
    expect(channels.get('channel')).toEqual(unread(a))

    await readThrough(target)
    expect(readChannel).toHaveBeenCalledTimes(2)
    expect(channels.size).toBe(0)
  })

  it('再接続で未読一覧を更新した後に先行する既読送信が失敗したら再送する', async () => {
    silenceExpectedErrors()
    const { pinia } = setup()
    const store = useUnreadStore(pinia)
    const first = Promise.withResolvers<void>()
    readChannel.mockReturnValueOnce(first.promise)

    const wrapper = mount(
      {
        setup() {
          useTimelineReadState('channel', () => ({ type: 'visible', id: a.id }))
          return () => null
        }
      },
      { global: { plugins: [pinia] } }
    )
    onTestFinished(() => wrapper.unmount())
    expect(readChannel).toHaveBeenCalledOnce()

    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(a)] })
    await store.refreshUnreadChannels()
    await flushPromises()
    expect(readChannel).toHaveBeenCalledOnce()

    first.reject(new Error('timeout'))
    await flushPromises()
    expect(readChannel).toHaveBeenCalledTimes(2)
    expect(readChannel).toHaveBeenLastCalledWith('channel', a.id)
    expect(store.unreadChannelsMap.value.has('channel')).toBe(false)
  })

  it('省略した既読要求のうち最新の位置だけを一度再送する', async () => {
    silenceExpectedErrors()
    const { channels, readThrough } = setup()
    const first = Promise.withResolvers<void>()
    readChannel
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('offline'))
    const target = { ...a, channelId: 'channel' }
    const sending = readThrough(target)
    await readThrough({ ...b, channelId: 'channel' })
    await readThrough(target)
    expect(readChannel).toHaveBeenCalledOnce()

    first.reject(new Error('timeout'))
    await sending
    expect(readChannel).toHaveBeenCalledTimes(2)
    expect(readChannel).toHaveBeenLastCalledWith('channel', b.id)
    expect(channels.get('channel')).toEqual(unread(a))
  })

  const setupDuplicateRead = async () => {
    silenceExpectedErrors()
    const store = setup()
    const first = Promise.withResolvers<void>()
    readChannel.mockReturnValueOnce(first.promise)
    const target = { ...a, channelId: 'channel' }
    const sending = store.readThrough(target)
    await store.readThrough(target)

    const failFirst = () => {
      first.reject(new Error('timeout'))
      return sending
    }

    return { ...store, failFirst }
  }

  it('既読イベントで未読がなくなったら再送しない', async () => {
    const { receive, failFirst } = await setupDuplicateRead()
    await receive({ id: 'channel', until: a })
    await failFirst()
    expect(readChannel).toHaveBeenCalledOnce()
  })

  it('省略した既読位置より後の新着だけが残っていれば再送しない', async () => {
    const { channels, failFirst } = await setupDuplicateRead()
    channels.set('channel', unread(b))
    await failFirst()
    expect(readChannel).toHaveBeenCalledOnce()
  })

  it('再ログイン後に旧セッションの既読要求を再送しない', async () => {
    const { pinia, failFirst } = await setupDuplicateRead()

    for (const [event, reset] of on.mock.calls) {
      if (event === 'reset') reset()
    }

    useUnreadStore(pinia).unreadChannelsMap.value.set('channel', unread(a))
    await failFirst()
    expect(readChannel).toHaveBeenCalledOnce()
  })

  it('より新しい位置の送信中に古い既読要求が失敗しても再送しない', async () => {
    const { channels, readThrough, failFirst } = await setupDuplicateRead()
    const next = Promise.withResolvers<void>()
    readChannel.mockReturnValueOnce(next.promise)

    channels.set('channel', { ...unread(a), updatedAt: b.createdAt, count: 2 })
    const latest = { ...b, channelId: 'channel' }
    const second = readThrough(latest)
    expect(readChannel).toHaveBeenCalledTimes(2)
    await failFirst()
    await readThrough(latest)
    expect(readChannel).toHaveBeenCalledTimes(2)

    getMyUnreadChannels.mockResolvedValueOnce({ data: [] })
    next.resolve()
    await second
    expect(channels.size).toBe(0)
  })

  it('部分既読の再照合に失敗しても、後続の既読イベントで復旧する', async () => {
    silenceExpectedErrors()
    const { channels, receive } = setup()
    const initial = { ...unread(a), updatedAt: b.createdAt, count: 2 }
    channels.set('channel', initial)
    getMyUnreadChannels
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: [unread(b)] })
    await receive({ id: 'channel', until: a })
    expect(channels.get('channel')).toEqual(initial)
    await receive({ id: 'channel', until: a })
    expect(channels.get('channel')).toEqual(unread(b))
    expect(getMyUnreadChannels).toHaveBeenCalledTimes(2)
  })

  it('ログインし直した後の同一チャンネルに旧セッションの既読応答を適用しない', async () => {
    const { pinia, readThrough } = setup()
    const store = useUnreadStore(pinia)
    const old = Promise.withResolvers<void>()
    const next = Promise.withResolvers<void>()
    readChannel
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(next.promise)
    const target = { ...a, channelId: 'channel' }
    const first = readThrough(target)
    for (const [event, reset] of on.mock.calls) {
      if (event === 'reset') reset()
    }

    store.unreadChannelsMap.value.set('channel', unread(a))
    const second = readThrough(target)
    old.resolve()
    await first
    expect(store.unreadChannelsMap.value.get('channel')).toEqual(unread(a))
    await readThrough(target)
    expect(readChannel).toHaveBeenCalledTimes(2)
    next.resolve()
    await second
    expect(store.unreadChannelsMap.value.size).toBe(0)
  })

  it.each([true, false])(
    '判定できない新着の照合をまとめ、リセット時には破棄する (reset = %s)',
    async reset => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const { pinia } = setup()
      const store = useUnreadStore(pinia)
      const list = Promise.withResolvers<{
        data: ReturnType<typeof unread>[]
      }>()
      const aggregate = { ...unread(a), count: 3, updatedAt: b.createdAt }
      getMyUnreadChannels
        .mockReturnValueOnce(list.promise)
        .mockResolvedValue({ data: [aggregate] })
      const pending = store.ensureUnreadChannels()
      for (const id of ['b', 'c']) {
        await add({
          sequence: ++creationSequence,
          message: { ...b, id, channelId: 'channel', userId: 'other' }
        })
      }

      list.resolve({ data: [aggregate] })
      await pending
      expect(store.unreadChannelsMap.value.get('channel')?.count).toBe(3)
      expect(getMyUnreadChannels).toHaveBeenCalledOnce()
      if (reset) {
        for (const [event, handler] of on.mock.calls) {
          if (event === 'reset') handler()
        }
      }

      await vi.runAllTimersAsync()
      expect(getMyUnreadChannels).toHaveBeenCalledTimes(reset ? 1 : 2)
      expect(store.unreadChannelsMap.value.size).toBe(reset ? 0 : 1)
    }
  )
})

it.each([true, false])(
  '一覧取得中の本文取得失敗をまとめて照合する (一覧の応答が先 %s)',
  async listFirst => {
    vi.useFakeTimers()
    try {
      const { pinia } = setup()
      const store = useUnreadStore(pinia)
      const response = Promise.withResolvers<{ data: never[] }>()
      getMyUnreadChannels
        .mockReturnValueOnce(response.promise)
        .mockResolvedValueOnce({ data: [unread(b)] })
      const failed = messageHandler('messageUnavailable')
      const loading = store.ensureUnreadChannels()
      const reception = { id: b.id, sequence: ++creationSequence }
      messageHandler('messageCreated')(reception)
      if (listFirst) {
        response.resolve({ data: [] })
        await loading
      }
      failed(reception)
      failed(reception)
      await vi.advanceTimersByTimeAsync(301)
      response.resolve({ data: [] })
      await loading
      await vi.advanceTimersByTimeAsync(301)
      expect(store.unreadChannelsMap.value.get('channel')).toEqual(unread(b))
      failed(reception)
      await vi.advanceTimersByTimeAsync(301)
      expect(getMyUnreadChannels).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  }
)
