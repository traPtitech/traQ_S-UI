import { ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'

import useActivityStream from '/@/components/Main/NavigationBar/NavigationContent/composables/useActivityStream'
import apis from '/@/lib/apis'
import { setTimelineStreamingState } from '/@/lib/websocket'

const { socket, messages, load } = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')

  return {
    socket: mitt<{ open: void; ready: void; reset: void }>(),
    messages: mitt<{
      addMessage: { message: ReturnType<typeof message> }
      deleteMessage: string
      updateMessage: ReturnType<typeof message>
    }>(),
    load: vi.fn().mockResolvedValue({ data: [] })
  }
})

vi.mock('/@/lib/apis', () => ({
  default: { getActivityTimeline: load }
}))

vi.mock('/@/lib/websocket', () => ({
  wsListener: socket,
  setTimelineStreamingState: vi.fn()
}))

const activityMode = ref({ all: true, perChannel: false })
vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({ activityMode })
}))

vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({})
}))

vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    channelsMap: ref(new Map([['channel', {}]])),
    waitForAvailable: () => Promise.resolve()
  })
}))

vi.mock('/@/store/entities/messages', () => ({
  messageMitt: messages
}))

const activity = {
  setup() {
    useActivityStream()

    return () => null
  }
}

it('refreshes the activity stream after the socket is ready', async () => {
  const wrapper = mount(activity)
  onTestFinished(() => wrapper.unmount())
  await flushPromises()

  socket.emit('open')
  await flushPromises()
  expect(apis.getActivityTimeline).toHaveBeenCalledOnce()
  expect(setTimelineStreamingState).not.toHaveBeenCalled()

  socket.emit('ready')
  await flushPromises()
  expect(apis.getActivityTimeline).toHaveBeenCalledTimes(2)
  expect(setTimelineStreamingState).toHaveBeenCalledExactlyOnceWith(true)
})

it('restores all-channel streaming when a cached activity tab is activated', async () => {
  vi.mocked(setTimelineStreamingState).mockClear()

  const wrapper = mount({
    components: { Activity: activity },
    data: () => ({ visible: true }),
    template: '<KeepAlive><Activity v-if="visible" /></KeepAlive>'
  })

  onTestFinished(() => wrapper.unmount())

  expect(setTimelineStreamingState).toHaveBeenCalledExactlyOnceWith(true)

  await wrapper.setData({ visible: false })
  vi.mocked(setTimelineStreamingState).mockClear()
  await wrapper.setData({ visible: true })

  expect(setTimelineStreamingState).toHaveBeenCalledExactlyOnceWith(true)
})

const message = (id: string, seconds: number) => ({
  id,
  channelId: 'channel',
  createdAt: '2026-01-01T00:00:0' + seconds + 'Z',
  updatedAt: '2026-01-01T00:00:0' + seconds + 'Z'
})

const start = async (perChannel = false) => {
  activityMode.value = { all: true, perChannel }
  const response = Promise.withResolvers<{
    data: ReturnType<typeof message>[]
  }>()
  load.mockReturnValueOnce(response.promise)
  const wrapper = mount({ setup: useActivityStream, render: () => null })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()
  return { response, vm: wrapper.vm }
}

it('replays concurrent edits, deletions and out-of-order arrivals over the activity list', async () => {
  const { response, vm } = await start()
  const a = message('a', 1)
  const b = message('b', 2)
  const c = message('c', 3)
  const edited = { ...a, updatedAt: c.updatedAt }
  messages.emit('deleteMessage', 'removed')
  messages.emit('addMessage', { message: c })
  messages.emit('addMessage', { message: b })
  messages.emit('updateMessage', edited)
  response.resolve({ data: [message('removed', 4), b, a] })
  await flushPromises()
  expect(vm['timeline']).toEqual([c, b, edited])
})

it('keeps the previous channel activity when a later arrival is deleted during the fetch', async () => {
  const { response, vm } = await start(true)
  const original = message('a', 1)
  const edited = { ...original, updatedAt: message('edit', 4).updatedAt }
  const other = { ...message('c', 2), channelId: 'other' }
  messages.emit('addMessage', { message: message('b', 3) })
  messages.emit('updateMessage', edited)
  messages.emit('deleteMessage', 'b')
  response.resolve({ data: [other, original] })
  await flushPromises()
  expect(vm['timeline']).toEqual([other, edited])
})

it.each([true, false])(
  'selects surviving arrivals after replaying out-of-order changes (per channel: %s)',
  async perChannel => {
    const { response, vm } = await start(perChannel)
    const a = message('a', 1)
    const b = message('b', 2)
    const c = message('c', 3)
    messages.emit('addMessage', { message: c })
    messages.emit('addMessage', { message: b })
    messages.emit('deleteMessage', c.id)
    response.resolve({ data: [a] })
    await flushPromises()
    expect(vm['timeline']).toEqual(perChannel ? [b] : [b, a])
  }
)

it('ignores a late response after reset', async () => {
  const { response, vm } = await start()
  socket.emit('reset')
  response.resolve({ data: [message('a', 1)] })
  await flushPromises()
  expect(vm['timeline']).toEqual([])
})

it.each([true, false])(
  'keeps the newer activity stream across reconnect (old request fails: %s)',
  async fails => {
    const { response, vm } = await start()
    const recent = message('latest', 3)
    const live = message('live', 4)
    load.mockResolvedValueOnce({ data: [recent] })
    socket.emit('ready')
    await flushPromises()
    messages.emit('addMessage', { message: live })

    if (fails) response.reject(new Error('offline'))
    else response.resolve({ data: [message('old', 1)] })
    await flushPromises()
    expect(vm['timeline']).toEqual([live, recent])
  }
)

it('preserves live changes across a failed refresh and recovers on the next ready', async () => {
  const { response, vm } = await start()
  const previous = message('old', 1)
  response.resolve({ data: [previous] })
  await flushPromises()

  const refresh = Promise.withResolvers<never>()
  load.mockReturnValueOnce(refresh.promise)
  socket.emit('ready')
  await flushPromises()
  const live = message('live', 2)
  messages.emit('deleteMessage', previous.id)
  messages.emit('addMessage', { message: live })
  refresh.reject(new Error('offline'))
  await flushPromises()
  expect(vm['timeline']).toEqual([live])

  const next = message('next', 3)
  load.mockResolvedValueOnce({ data: [next, live] })
  socket.emit('ready')
  await flushPromises()
  expect(vm['timeline']).toEqual([next, live])
})
