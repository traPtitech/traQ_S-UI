import { ChannelSubscribeLevel, ChannelViewState } from '@traptitech/traq'

import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { onTestFinished } from 'vitest'

const { socket, api } = await vi.hoisted(async () => ({
  socket: (await import('mitt')).default<Record<string, unknown>>(),
  api: {
    getChannel: vi.fn(),
    getChannels: vi.fn(),
    getMyViewStates: vi.fn(),
    getMyChannelSubscriptions: vi.fn(),
    setChannelSubscribeLevel: vi.fn(),
    getMyUnreadChannels: vi.fn(),
    getMessage: vi.fn()
  }
}))
vi.mock('/@/lib/websocket', () => ({ wsListener: socket }))
vi.mock('/@/lib/apis', () => ({ default: api }))
vi.mock('/@/lib/beacon', () => ({ default: vi.fn() }))
vi.mock('/@/lib/dom/browser', () => ({ checkBadgeAPISupport: () => false }))
vi.mock('/@/lib/notification/notification', () => ({
  removeNotification: vi.fn()
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({
    myId: { value: 'me' },
    detail: { value: { groups: [] } }
  })
}))

const message = {
  id: 'm',
  channelId: 'c',
  userId: 'other',
  content: 'hello',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
}
const mention = '!{"type":"user","id":"me","raw":"@me"}'
const laterTime = '2026-01-01T00:00:01Z'
const edited = { ...message, updatedAt: laterTime }
const subscription = { channelId: 'c', level: ChannelSubscribeLevel.subscribed }
const viewing = {
  key: 'tab',
  channelId: 'c',
  state: ChannelViewState.Monitoring
}
const unread = {
  channelId: 'c',
  oldestMessageId: 'm',
  count: 1,
  since: message.createdAt,
  updatedAt: message.createdAt,
  noticeable: false
}
const channel = { id: 'c', parentId: null, children: [] }
const channels = { public: [channel], dm: [] }

const setup = async ({
  subscribed = false,
  monitoring = false,
  force = false,
  dm = false
} = {}) => {
  vi.resetModules()
  vi.resetAllMocks()
  socket.all.clear()
  vi.useFakeTimers()
  const pinia = createPinia()
  setActivePinia(pinia)
  onTestFinished(() => {
    disposePinia(pinia)
    vi.useRealTimers()
  })
  const { useUnreadStore } = await import('/@/store/domain/unread')
  const { useChannelsStore } = await import('/@/store/entities/channels')
  const { useSubscriptionStore } = await import('/@/store/domain/subscription')
  const { useViewStatesStore } = await import('/@/store/domain/viewStates')
  const store = useUnreadStore()
  api.getChannels.mockResolvedValue({
    data: { public: dm ? [] : [{ ...channel, force }], dm: [] }
  })
  api.getMyViewStates.mockResolvedValue({ data: monitoring ? [viewing] : [] })
  api.getMyChannelSubscriptions.mockResolvedValue({
    data: subscribed ? [subscription] : []
  })
  api.getMyUnreadChannels.mockResolvedValue({ data: [] })
  api.getMessage.mockResolvedValue({ data: message })
  await Promise.all([
    useChannelsStore().ensureChannels(),
    useViewStatesStore().ensureViewStates(),
    useSubscriptionStore().ensureSubscriptions(),
    store.ensureUnreadChannels()
  ])
  const receive = async (entries: (typeof unread)[] = []) => {
    const snapshot = Promise.withResolvers<{ data: (typeof unread)[] }>()
    api.getMyUnreadChannels.mockReturnValueOnce(snapshot.promise)
    socket.emit('ready', undefined)
    socket.emit('MESSAGE_CREATED', { id: 'm' })
    snapshot.resolve({ data: entries })
    await flushPromises()
  }

  return {
    receive,
    subscriptions: useSubscriptionStore(),
    refresh: store.refreshUnreadChannels,
    entry: () => store.unreadChannelsMap.value.get('c'),
    count: () => store.unreadChannelsMap.value.get('c')?.count ?? 0
  }
}

it.each([
  {
    change: 'removed',
    subscribed: false,
    expected: { ...unread, noticeable: true }
  },
  { change: 'added', subscribed: false, expected: undefined },
  {
    change: 'removed',
    subscribed: true,
    expected: { ...unread, noticeable: true }
  },
  { change: 'added', subscribed: true, expected: unread }
])(
  'uses the original mention state when a mention is $change before the body arrives (subscribed: $subscribed)',
  async ({ change, subscribed, expected }) => {
    const { receive, entry } = await setup({ subscribed })
    const body = Promise.withResolvers<unknown>()
    api.getMessage.mockReturnValueOnce(body.promise)
    await receive()

    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: expected ? [expected] : []
    })
    body.resolve({
      data: change === 'added' ? { ...edited, content: mention } : edited
    })
    await flushPromises()
    expect(entry()).toBeUndefined()

    await vi.advanceTimersByTimeAsync(301)
    expect(entry()).toEqual(expected)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it.each(['citation', 'force', 'mention'])(
  'recognizes a %s without reconciling when the notification is certain',
  async reason => {
    const { entry } = await setup({ force: reason === 'force' })
    api.getMessage.mockResolvedValueOnce({
      data: reason === 'mention' ? { ...message, content: mention } : edited
    })
    socket.emit('MESSAGE_CREATED', {
      id: message.id,
      is_citing: reason === 'citation'
    })
    await vi.advanceTimersByTimeAsync(301)
    expect(entry()).toEqual({ ...unread, noticeable: true })
    expect(api.getMyUnreadChannels).toHaveBeenCalledOnce()
  }
)

it.each(['success', 'failure', 'pending'])(
  'reconciles a deletion before the body arrives (body request: %s)',
  async outcome => {
    const { refresh, count } = await setup({ subscribed: true })
    const body = Promise.withResolvers<unknown>()
    const list = Promise.withResolvers<unknown>()
    api.getMessage.mockReturnValueOnce(body.promise)
    api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
    const loading = refresh()

    socket.emit('MESSAGE_CREATED', { id: message.id })
    socket.emit('MESSAGE_DELETED', { id: message.id })
    list.resolve({ data: [unread] })
    await loading

    if (outcome === 'success') body.resolve({ data: message })
    if (outcome === 'failure') body.reject(new Error('deleted'))
    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(0)

    body.resolve({ data: message })
    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(0)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it('invalidates an outstanding list even when the deleted body request is still pending', async () => {
  const { refresh, count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  const list = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
  const loading = refresh()

  socket.emit('MESSAGE_CREATED', { id: message.id })
  socket.emit('MESSAGE_DELETED', { id: message.id })
  await vi.advanceTimersByTimeAsync(301)
  list.resolve({ data: [unread] })
  await loading
  expect(count()).toBe(0)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)

  body.reject(new Error('deleted'))
  await vi.advanceTimersByTimeAsync(301)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
})

it('drops pending arrivals on reset before a late deletion or body failure', async () => {
  const { count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)

  socket.emit('MESSAGE_CREATED', { id: message.id })
  socket.emit('reset', undefined)
  socket.emit('MESSAGE_DELETED', { id: message.id })
  body.reject(new Error('offline'))
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(0)
  expect(api.getMyUnreadChannels).toHaveBeenCalledOnce()
})

it.each([true, false])(
  'keeps a message read when its read notification arrives first (list first: %s)',
  async listFirst => {
    const { refresh, count } = await setup({ subscribed: true })
    const body = Promise.withResolvers<unknown>()
    const list = Promise.withResolvers<unknown>()
    api.getMessage.mockReturnValueOnce(body.promise)
    api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
    const loading = refresh()

    socket.emit('MESSAGE_READ', { id: 'c', until: message })
    socket.emit('MESSAGE_CREATED', { id: message.id })

    if (listFirst) {
      list.resolve({ data: [] })
      await loading
    }

    body.resolve({ data: message })
    await flushPromises()
    expect(count()).toBe(0)

    if (!listFirst) {
      list.resolve({ data: [] })
      await loading
    }

    expect(count()).toBe(0)
    const next = { ...message, id: 'next' }
    api.getMessage.mockResolvedValueOnce({ data: next })
    socket.emit('MESSAGE_CREATED', { id: next.id })
    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(1)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
  }
)

it.each([true, false])(
  'reconciles an arrival deleted during a refresh (included in the response: %s)',
  async included => {
    const { refresh, count } = await setup({ subscribed: true })
    const list = Promise.withResolvers<unknown>()
    api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
    const loading = refresh()
    socket.emit('MESSAGE_CREATED', { id: message.id })
    await flushPromises()
    expect(count()).toBe(1)

    socket.emit('MESSAGE_DELETED', { id: message.id })
    list.resolve({ data: included ? [unread] : [] })
    await loading
    if (!included) expect(count()).toBe(0)

    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(0)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it('drops a deleted arrival even when the subscription check finishes after the list', async () => {
  const { count } = await setup({ subscribed: true })
  const list = Promise.withResolvers<unknown>()
  const levels = Promise.withResolvers<unknown>()
  api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
  api.getMyChannelSubscriptions.mockReturnValueOnce(levels.promise)
  socket.emit('ready', undefined)
  socket.emit('MESSAGE_CREATED', { id: message.id })
  await flushPromises()

  socket.emit('MESSAGE_DELETED', { id: message.id })
  list.resolve({ data: [] })
  await flushPromises()
  levels.resolve({ data: [subscription] })
  await flushPromises()
  expect(count()).toBe(0)
  await vi.advanceTimersByTimeAsync(301)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
})

it('keeps the other arrival without refetching for an unrelated deletion', async () => {
  const { refresh, count } = await setup({ subscribed: true })
  const list = Promise.withResolvers<unknown>()
  api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
  const loading = refresh()
  socket.emit('MESSAGE_CREATED', { id: message.id })
  await flushPromises()
  socket.emit('MESSAGE_DELETED', { id: 'other' })
  list.resolve({ data: [] })
  await loading
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it('reconciles a view change during body retrieval outside of a reconnect', async () => {
  const { count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })

  socket.emit('MESSAGE_CREATED', { id: 'm' })
  socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [viewing] })
  body.resolve({ data: message })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it('reconciles a subscription change while waiting for the previous subscription list', async () => {
  const { receive, count } = await setup({ subscribed: true })
  const list = Promise.withResolvers<unknown>()
  api.getMyChannelSubscriptions.mockReturnValueOnce(list.promise)
  await receive()

  api.getMyChannelSubscriptions.mockResolvedValueOnce({ data: [] })
  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
  socket.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: 'c' })
  list.resolve({ data: [subscription] })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
})

it.each([
  { change: 'view', previous: true, expected: 0 },
  { change: 'view', previous: false, expected: 1 },
  { change: 'subscription', previous: true, expected: 1 },
  { change: 'subscription', previous: false, expected: 0 },
  { change: 'local', previous: true, expected: 1 },
  { change: 'local', previous: false, expected: 0 }
])(
  'reconciles a $change change before the body arrives (previous: $previous)',
  async ({ change, previous, expected }) => {
    const { receive, count, subscriptions } = await setup({
      subscribed: change === 'view' || previous,
      monitoring: change === 'view' && previous
    })
    const body = Promise.withResolvers<unknown>()
    api.getMessage.mockReturnValueOnce(body.promise)
    await receive()
    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: expected ? [unread] : []
    })

    if (change === 'view') {
      socket.emit('USER_VIEWSTATE_CHANGED', {
        view_states: previous ? [] : [viewing]
      })
    } else if (change === 'subscription') {
      api.getMyChannelSubscriptions.mockResolvedValueOnce({
        data: previous ? [] : [subscription]
      })
      socket.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: 'c' })
    } else {
      await subscriptions.changeSubscriptionLevel(
        'c',
        previous ? ChannelSubscribeLevel.none : ChannelSubscribeLevel.subscribed
      )
    }

    body.resolve({ data: message })
    await flushPromises()
    expect(count()).toBe(0)
    await vi.advanceTimersByTimeAsync(301)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
    expect(count()).toBe(expected)
  }
)

it.each([true, false])(
  'uses the server unread count during a debounced edit on reconnect (previously subscribed: %s)',
  async subscribed => {
    const { subscriptions, receive, count } = await setup({ subscribed })
    await subscriptions.changeSubscriptionLevel(
      'c',
      subscribed ? ChannelSubscribeLevel.none : ChannelSubscribeLevel.subscribed
    )
    await receive()
    expect(count()).toBe(0)

    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: subscribed ? [unread] : []
    })
    await vi.advanceTimersByTimeAsync(301)
    expect(api.setChannelSubscribeLevel).not.toHaveBeenCalled()
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
    expect(count()).toBe(subscribed ? 1 : 0)

    await vi.advanceTimersByTimeAsync(5000)
    expect(api.setChannelSubscribeLevel).toHaveBeenCalledOnce()
    expect(count()).toBe(subscribed ? 1 : 0)
  }
)

it.each(['saving', 'saved', 'rolled back'])(
  'reconciles an arrival during a subscription save when the body arrives while %s',
  async phase => {
    const { subscriptions, count } = await setup({ subscribed: true })
    const save = Promise.withResolvers<void>()
    const body = Promise.withResolvers<unknown>()
    api.setChannelSubscribeLevel.mockReturnValueOnce(save.promise)
    api.getMessage.mockReturnValueOnce(body.promise)
    await subscriptions.changeSubscriptionLevel('c', ChannelSubscribeLevel.none)
    const saving = subscriptions.flushSubscription('c')
    socket.emit('MESSAGE_CREATED', { id: message.id })
    await flushPromises()

    if (phase !== 'saving') {
      if (phase === 'saved') save.resolve()
      else save.reject(new Error('offline'))
      await saving
    }

    api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
    body.resolve({ data: message })
    await flushPromises()
    expect(count()).toBe(0)
    await vi.advanceTimersByTimeAsync(301)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
    expect(count()).toBe(1)

    if (phase === 'saving') {
      save.resolve()
      await saving
    }
  }
)

it('keeps local unread counts for unrelated edits and arrivals after a save', async () => {
  const { subscriptions, count } = await setup()
  await subscriptions.changeSubscriptionLevel(
    'other',
    ChannelSubscribeLevel.subscribed
  )
  await subscriptions.changeSubscriptionLevel(
    'c',
    ChannelSubscribeLevel.subscribed
  )
  await subscriptions.flushSubscription('c')
  socket.emit('MESSAGE_CREATED', { id: message.id })
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledOnce()
})

it('only reconciles messages received before the change when bodies arrive in reverse order', async () => {
  const { receive, count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  const later = {
    ...message,
    id: 'later',
    createdAt: laterTime,
    updatedAt: laterTime
  }
  api.getMessage
    .mockReturnValueOnce(body.promise)
    .mockResolvedValueOnce({ data: later })
  await receive()
  api.getMyUnreadChannels.mockResolvedValueOnce({
    data: [{ ...unread, count: 2, updatedAt: later.createdAt }]
  })
  socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [viewing] })
  socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [] })
  socket.emit('MESSAGE_CREATED', { id: later.id })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)

  body.resolve({ data: message })
  await flushPromises()
  expect(count()).toBe(1)
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(2)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
})

it('skips reconciliation if a newer snapshot already covers the delayed message', async () => {
  const { receive, count, refresh } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  await receive()
  socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [viewing] })
  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
  await refresh()

  body.resolve({ data: message })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
})

it('keeps unrelated view and subscription changes out of the unread count', async () => {
  const { receive, count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  await receive()
  socket.emit('USER_VIEWSTATE_CHANGED', {
    view_states: [{ ...viewing, channelId: 'other' }]
  })
  socket.emit('CHANNEL_SUBSCRIBERS_CHANGED', { id: 'other' })

  body.resolve({ data: message })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it('drops delayed messages when the session changes', async () => {
  const { receive, count } = await setup({ subscribed: true })
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  await receive()
  socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [viewing] })
  socket.emit('reset', undefined)
  body.resolve({ data: message })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(0)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it.each([true, false])(
  'reconciles new DMs whose bodies arrive before CHANNEL_CREATED (syncing: %s)',
  async syncing => {
    const { count } = await setup({ dm: true })
    const list = Promise.withResolvers<unknown>()

    if (syncing) {
      api.getMyUnreadChannels.mockReturnValueOnce(list.promise)
      socket.emit('ready', undefined)
      await flushPromises()
    }

    const before = api.getMyUnreadChannels.mock.calls.length
    api.getMessage
      .mockResolvedValueOnce({ data: message })
      .mockResolvedValueOnce({
        data: { ...message, id: 'second' }
      })
    socket.emit('MESSAGE_CREATED', { id: 'm' })
    socket.emit('MESSAGE_CREATED', { id: 'second' })
    await flushPromises()

    socket.emit('CHANNEL_CREATED', { id: 'c', dm_user_id: 'other' })
    list.resolve({ data: [] })
    await flushPromises()
    expect(count()).toBe(0)

    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: [{ ...unread, count: 2 }]
    })
    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(2)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(before + 1)
  }
)

it.each([true, false])(
  'reconciles arrivals during a channel update on reconnect (new force: %s)',
  async force => {
    const { entry } = await setup({ force: !force })
    const snapshot = Promise.withResolvers<unknown>()
    const detail = Promise.withResolvers<unknown>()
    api.getMyUnreadChannels.mockReturnValueOnce(snapshot.promise)
    api.getChannel.mockReturnValueOnce(detail.promise)
    socket.emit('ready', undefined)
    await flushPromises()

    socket.emit('CHANNEL_UPDATED', { id: channel.id })
    socket.emit('MESSAGE_CREATED', { id: message.id })
    await flushPromises()
    expect(entry()).toBeUndefined()

    snapshot.resolve({ data: [] })
    await flushPromises()
    detail.resolve({ data: { ...channel, force } })
    await flushPromises()

    const expected = force ? { ...unread, noticeable: true } : undefined
    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: expected ? [expected] : []
    })
    await vi.advanceTimersByTimeAsync(301)
    expect(entry()).toEqual(expected)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it.each([true, false])(
  'uses the force setting at reception if a later update finishes before the body (previous force: %s)',
  async force => {
    const { entry } = await setup({ force })
    const body = Promise.withResolvers<unknown>()
    const snapshot = Promise.withResolvers<unknown>()
    api.getMyUnreadChannels.mockReturnValueOnce(snapshot.promise)
    api.getMessage.mockReturnValueOnce(body.promise)
    api.getChannel.mockResolvedValueOnce({
      data: { ...channel, force: !force }
    })
    socket.emit('ready', undefined)
    await flushPromises()

    socket.emit('MESSAGE_CREATED', { id: message.id })
    socket.emit('CHANNEL_UPDATED', { id: channel.id })
    await flushPromises()
    body.resolve({ data: message })
    await flushPromises()
    snapshot.resolve({ data: [] })
    await flushPromises()
    expect(entry()).toBeUndefined()

    const expected = force ? { ...unread, noticeable: true } : undefined
    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: expected ? [expected] : []
    })
    await vi.advanceTimersByTimeAsync(301)
    expect(entry()).toEqual(expected)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)

    api.getMessage.mockResolvedValueOnce({
      data: {
        ...message,
        id: 'next',
        createdAt: laterTime,
        updatedAt: laterTime
      }
    })
    socket.emit('MESSAGE_CREATED', { id: 'next' })
    await vi.advanceTimersByTimeAsync(301)
    expect(entry()?.oldestMessageId).toBe(force ? 'm' : 'next')
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it('classifies arrivals immediately while a different channel is updating', async () => {
  const { entry } = await setup({ subscribed: true })
  const detail = Promise.withResolvers<unknown>()
  api.getChannel.mockReturnValueOnce(detail.promise)
  socket.emit('CHANNEL_UPDATED', { id: 'other' })
  socket.emit('MESSAGE_CREATED', { id: message.id })
  await flushPromises()
  expect(entry()).toEqual(unread)

  detail.resolve({ data: { ...channel, id: 'other' } })
  await vi.advanceTimersByTimeAsync(301)
  expect(api.getMyUnreadChannels).toHaveBeenCalledOnce()
})

it('ignores known unsubscribed channels without another unread request', async () => {
  const { count } = await setup()
  socket.emit('MESSAGE_CREATED', { id: 'm' })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(0)
  expect(api.getMyUnreadChannels).toHaveBeenCalledOnce()
})

it('recognizes a DM created while disconnected even when the message arrives first', async () => {
  const { receive, count } = await setup({ dm: true })
  const list = Promise.withResolvers<unknown>()
  api.getChannels.mockReturnValueOnce(list.promise)
  await receive()
  list.resolve({ data: { public: [], dm: [{ id: 'c', userId: 'other' }] } })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it.each([true, false])(
  'uses the new subscription after reconnect (previously subscribed: %s)',
  async previous => {
    const { receive, count } = await setup({ subscribed: previous })
    const list = Promise.withResolvers<unknown>()
    api.getMyChannelSubscriptions.mockReturnValueOnce(list.promise)
    await receive()
    expect(count()).toBe(0)
    list.resolve({ data: previous ? [] : [subscription] })
    await flushPromises()
    expect(count()).toBe(previous ? 0 : 1)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
  }
)

it.each([true, false])(
  'uses the new view state after reconnect (previously monitoring: %s)',
  async previous => {
    const { receive, count } = await setup({
      subscribed: true,
      monitoring: previous
    })
    const list = Promise.withResolvers<unknown>()
    api.getMyViewStates.mockReturnValueOnce(list.promise)
    await receive()
    list.resolve({ data: previous ? [] : [viewing] })
    await flushPromises()
    expect(count()).toBe(previous ? 1 : 0)
  }
)

it.each(['channels', 'views', 'subscriptions'] as const)(
  'resumes local unread counts after retrying a failed %s sync',
  async resource => {
    const { count } = await setup({ subscribed: true })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => log.mockRestore())
    const load = {
      channels: api.getChannels,
      views: api.getMyViewStates,
      subscriptions: api.getMyChannelSubscriptions
    }[resource]
    load.mockRejectedValueOnce(new Error('offline'))
    socket.emit('ready', undefined)
    await flushPromises()
    api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
    socket.emit('MESSAGE_CREATED', { id: message.id })
    await vi.advanceTimersByTimeAsync(301)
    expect(count()).toBe(1)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)

    await vi.advanceTimersByTimeAsync(1500)
    expect(load).toHaveBeenCalledTimes(3)
    api.getMessage.mockResolvedValueOnce({
      data: {
        ...message,
        id: 'next',
        createdAt: laterTime,
        updatedAt: laterTime
      }
    })
    socket.emit('MESSAGE_CREATED', { id: 'next' })
    await flushPromises()
    expect(count()).toBe(2)
    await vi.advanceTimersByTimeAsync(301)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  }
)

it('bounds unread reloads without starving them during a prolonged sync failure', async () => {
  const { count } = await setup({ subscribed: true })
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  api.getChannels.mockRejectedValue(new Error('offline'))
  socket.emit('ready', undefined)
  await flushPromises()
  await vi.advanceTimersByTimeAsync(11000)
  expect(api.getChannels).toHaveBeenCalledTimes(5)

  const receive = (id: string) => {
    api.getMessage.mockResolvedValueOnce({ data: { ...message, id } })
    socket.emit('MESSAGE_CREATED', { id })
  }

  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
  receive('m')
  await vi.advanceTimersByTimeAsync(200)
  receive('second')
  await vi.advanceTimersByTimeAsync(200)
  expect(count()).toBe(1)

  api.getMyUnreadChannels.mockResolvedValueOnce({
    data: [{ ...unread, count: 5 }]
  })
  for (const id of ['third', 'fourth', 'fifth']) {
    receive(id)
    await vi.advanceTimersByTimeAsync(420)
  }

  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(3000)
  expect(count()).toBe(5)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(4)
  expect(api.getChannels).toHaveBeenCalledTimes(5)
})

it('applies a slow unread reload before reconciling later arrivals', async () => {
  const { count } = await setup({ subscribed: true })
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  api.getChannels.mockRejectedValue(new Error('offline'))
  socket.emit('ready', undefined)
  await flushPromises()

  const first = Promise.withResolvers<unknown>()
  const next = Promise.withResolvers<unknown>()
  api.getMyUnreadChannels
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(next.promise)
  socket.emit('MESSAGE_CREATED', { id: message.id })
  await vi.advanceTimersByTimeAsync(301)
  api.getMessage.mockResolvedValueOnce({ data: { ...message, id: 'later' } })
  socket.emit('MESSAGE_CREATED', { id: 'later' })
  await vi.advanceTimersByTimeAsync(3100)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)

  first.resolve({ data: [unread] })
  await flushPromises()
  expect(count()).toBe(1)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(4)

  next.resolve({ data: [{ ...unread, count: 2 }] })
  await flushPromises()
  expect(count()).toBe(2)
})

it('reconciles when the subscription refresh fails before the body arrives', async () => {
  const { receive, count } = await setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => log.mockRestore())
  const body = Promise.withResolvers<unknown>()
  api.getMessage.mockReturnValueOnce(body.promise)
  api.getMyChannelSubscriptions.mockRejectedValueOnce(new Error('offline'))
  await receive()
  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
  body.resolve({ data: message })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
  expect(count()).toBe(1)
})

it('does not double count a message included during synchronization', async () => {
  const { receive, count } = await setup()
  const list = Promise.withResolvers<unknown>()
  api.getMyChannelSubscriptions.mockReturnValueOnce(list.promise)
  await receive([unread])
  list.resolve({ data: [subscription] })
  await flushPromises()
  expect(count()).toBe(1)
})

it('counts only distinct messages when the oldest unread notification arrives after the list', async () => {
  const { refresh, count } = await setup({ subscribed: true })
  api.getMyUnreadChannels.mockResolvedValueOnce({ data: [unread] })
  await refresh()
  expect(count()).toBe(1)

  socket.emit('MESSAGE_CREATED', { id: message.id })
  await flushPromises()
  expect(count()).toBe(1)

  const next = { ...message, id: 'next' }
  api.getMessage.mockResolvedValueOnce({ data: next })
  socket.emit('MESSAGE_CREATED', { id: next.id })
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(2)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it('drops messages waiting for synchronization when the session changes', async () => {
  const { receive, count } = await setup({ subscribed: true })
  const list = Promise.withResolvers<unknown>()
  api.getMyChannelSubscriptions.mockReturnValueOnce(list.promise)
  await receive()
  socket.emit('reset', undefined)
  list.resolve({ data: [subscription] })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(301)
  expect(count()).toBe(0)
  expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(2)
})

it.each(['channels', 'subscriptions'])(
  'keeps a viewed message read when leaving during the %s refresh',
  async delayed => {
    const { receive, count } = await setup({
      subscribed: true,
      monitoring: true
    })
    const pending = Promise.withResolvers<unknown>()
    const load =
      delayed === 'channels' ? api.getChannels : api.getMyChannelSubscriptions
    load.mockReturnValueOnce(pending.promise)
    await receive()
    socket.emit('USER_VIEWSTATE_CHANGED', { view_states: [] })
    pending.resolve({
      data: delayed === 'channels' ? channels : [subscription]
    })
    await flushPromises()
    expect(count()).toBe(0)
  }
)

it.each([true, false])(
  'reconciles a view change during view synchronization (previously monitoring: %s)',
  async previous => {
    const { receive, count } = await setup({
      subscribed: true,
      monitoring: previous
    })
    const pending = Promise.withResolvers<unknown>()
    api.getMyViewStates.mockReturnValueOnce(pending.promise)
    await receive()
    api.getMyUnreadChannels.mockResolvedValueOnce({
      data: previous ? [] : [unread]
    })
    socket.emit('USER_VIEWSTATE_CHANGED', {
      view_states: previous ? [] : [viewing]
    })
    await flushPromises()
    expect(count()).toBe(0)

    await vi.advanceTimersByTimeAsync(301)
    expect(api.getMyUnreadChannels).toHaveBeenCalledTimes(3)
    expect(count()).toBe(previous ? 0 : 1)
    pending.resolve({ data: previous ? [viewing] : [] })
    await flushPromises()
    expect(count()).toBe(previous ? 0 : 1)
  }
)
