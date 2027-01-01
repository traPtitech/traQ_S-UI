import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import { useTimelineReadState } from '/@/composables/message/useTimelineReadState'
import type { MessageReadEvent } from '/@/lib/websocket/events'
import { useSubscriptionStore } from '/@/store/domain/subscription'

const { readChannel, getMyUnreadChannels, on, onMessage } = vi.hoisted(() => ({
  readChannel: vi.fn(),
  getMyUnreadChannels: vi.fn(),
  onMessage: vi.fn(),
  on: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: { readChannel, getMyUnreadChannels }
}))
vi.mock('/@/lib/websocket', () => ({ wsListener: { on } }))
vi.mock('/@/lib/notification/notification', () => ({
  removeNotification: vi.fn()
}))
vi.mock('/@/lib/markdown/detector', () => ({ detectMentionOfMe: vi.fn() }))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: { value: 'me' }, detail: { value: undefined } })
}))
vi.mock('/@/store/domain/viewStates', () => ({
  useViewStatesStore: () => ({ monitoringChannels: { value: new Set() } })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    channelsMap: { value: new Map() },
    dmChannelsMap: { value: new Map([['channel', {}]]) }
  })
}))
vi.mock('/@/composables/useWindowForeground', () => ({
  useWindowForeground: () => ({ value: true })
}))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: onMessage },
  useMessagesStore: () => ({
    getCreationSequence: () => 5,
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

const setup = () => {
  vi.clearAllMocks()
  const pinia = createPinia()
  const { unreadChannelsMap, readThrough, refreshUnreadChannel } =
    useSubscriptionStore(pinia)
  const receive: (event: MessageReadEvent) => Promise<void> =
    on.mock.calls.find(([type]) => type === 'MESSAGE_READ')?.[1]
  const channels = unreadChannelsMap.value
  channels.set('channel', unread(a))

  return { pinia, channels, readThrough, receive, refreshUnreadChannel }
}

describe('既読の境界', () => {
  it('未読一覧の取得前に受信した新着は本文の取得が遅れても二重加算しない', async () => {
    const { pinia } = setup()
    const store = useSubscriptionStore(pinia)
    getMyUnreadChannels.mockResolvedValueOnce({ data: [unread(a)] })
    await store.fetchUnreadChannels()

    const add = onMessage.mock.calls.find(
      ([type]) => type === 'addMessage'
    )?.[1]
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
    const add = onMessage.mock.calls.find(
      ([type]) => type === 'addMessage'
    )?.[1]

    for (const message of [b, { ...a, id: 'c' }, a]) {
      await add({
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
