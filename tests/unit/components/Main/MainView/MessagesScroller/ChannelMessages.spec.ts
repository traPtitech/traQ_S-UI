import { ref } from 'vue'

import { mount } from '@vue/test-utils'
import mitt from 'mitt'

import ChannelMessages from '/@/components/Main/MainView/MessagesScroller/ChannelMessages.vue'

const messageMitt = mitt<{ reconnect: void }>()
const syncMessageThreads = vi.fn().mockResolvedValue(undefined)
const flag = ref(false)

vi.mock('/@/store/app/featureFlagSettings', () => ({
  useFeatureFlagSettings: () => ({
    restoring: ref(false),
    featureFlags: { message_scroll_anchor: { enabled: flag.value } }
  })
}))
vi.mock('/@/store/entities/messages', () => ({
  get messageMitt() {
    return messageMitt
  },
  useMessagesStore: () => ({ syncMessageThreads })
}))
vi.mock('/@/store/entities/channels', () => ({
  useChannelsStore: () => ({ channelsMap: ref(new Map()) })
}))
vi.mock('/@/store/entities/threads', () => ({
  useThreadsStore: () => ({
    threadsMap: ref(new Map([['thread', { archived: true }]]))
  })
}))

const list = (id: string) => ({
  props: ['showThreadButton', 'isArchived'],
  setup: () => ({ messageIds: [id] }),
  template: '<div />'
})

it.each([false, true])(
  'syncs the active list on reconnect (timeline: %s)',
  async enabled => {
    flag.value = enabled
    syncMessageThreads.mockClear()

    const legacy = list('legacy')
    const timeline = list('timeline')
    const wrapper = mount(ChannelMessages, {
      props: { channelId: 'parent', showThreadButton: true },
      global: {
        stubs: {
          LegacyChannelMessages: legacy,
          TimelineChannelMessages: timeline
        }
      }
    })
    onTestFinished(() => wrapper.unmount())

    const active = wrapper.getComponent(enabled ? timeline : legacy)
    expect(active.props('showThreadButton')).toBe(true)
    messageMitt.emit('reconnect')
    expect(syncMessageThreads).toHaveBeenCalledExactlyOnceWith([
      enabled ? 'timeline' : 'legacy'
    ])

    await wrapper.setProps({ channelId: 'thread', showThreadButton: false })
    expect(active.props('isArchived')).toBe(true)
    messageMitt.emit('reconnect')
    expect(syncMessageThreads).toHaveBeenCalledTimes(1)
  }
)
