import { ref } from 'vue'

import { mount } from '@vue/test-utils'

import useActivityStream from '/@/components/Main/NavigationBar/NavigationContent/composables/useActivityStream'
import { setTimelineStreamingState } from '/@/lib/websocket'

vi.mock('/@/lib/apis', () => ({
  default: { getActivityTimeline: vi.fn().mockResolvedValue({ data: [] }) }
}))

vi.mock('/@/lib/websocket', () => ({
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

vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({ fetchThread: vi.fn() })
}))

vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: vi.fn(), off: vi.fn() }
}))

it('restores all-channel streaming when a cached activity tab is activated', async () => {
  const activity = {
    setup() {
      useActivityStream()
      return () => null
    }
  }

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
