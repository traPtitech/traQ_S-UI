import { ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'

import useActivityStream from '/@/components/Main/NavigationBar/NavigationContent/composables/useActivityStream'
import apis from '/@/lib/apis'
import { setTimelineStreamingState } from '/@/lib/websocket'

const socket = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')

  return mitt<{ open: void; ready: void }>()
})

vi.mock('/@/lib/apis', () => ({
  default: { getActivityTimeline: vi.fn().mockResolvedValue({ data: [] }) }
}))

vi.mock('/@/lib/websocket', () => ({
  wsListener: socket,
  setTimelineStreamingState: vi.fn()
}))

vi.mock('/@/store/app/browserSettings', () => ({
  useBrowserSettings: () => ({
    activityMode: ref({ all: true, perChannel: false })
  })
}))

vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({})
}))

vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({
    bothChannelsMapInitialFetchPromise: Promise.resolve()
  })
}))

vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: vi.fn(), off: vi.fn() }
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
