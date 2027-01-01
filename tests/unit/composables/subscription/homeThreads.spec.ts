import { ChannelSubscribeLevel, ThreadSubscribeLevel } from '@traptitech/traq'

import { effectScope } from 'vue'
import { routerKey } from 'vue-router'

import { RouterLinkStub, flushPromises, shallowMount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'

import ChannelElement from '/@/components/Main/NavigationBar/ChannelList/ChannelElement.vue'
import ChannelElementIcon from '/@/components/Main/NavigationBar/ChannelList/ChannelElementIcon.vue'
import useNavigationSelectorEntry from '/@/components/Main/NavigationBar/composables/useNavigationSelectorEntry'
import useChannelsWithNotification from '/@/composables/subscription/useChannelsWithNotification'
import apis from '/@/lib/apis'
import { rootChannelId } from '/@/lib/channelTree'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'
import { useMainViewStore } from '/@/store/ui/mainView'

import { createThreadDetail } from '../../mocks/thread'

vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => ({ getQallingState: () => undefined })
}))
const parentId = '10000000-0000-4000-8000-000000000001'
const id = '10000000-0000-4000-8000-000000000002'
const dm = '10000000-0000-4000-8000-000000000003'
const thread = createThreadDetail({ id, parentId, parentMessageId: 'message' })
const parent = {
  id: parentId,
  name: 'general',
  parentId: rootChannelId,
  archived: false,
  force: false,
  topic: '',
  children: []
}
const unread = (channelId: string, day = 1, noticeable = false) => {
  const updatedAt = new Date(2026, 0, day).toISOString()
  useSubscriptionStore().unreadChannelsMap.value.set(channelId, {
    channelId,
    count: 2,
    updatedAt,
    since: updatedAt,
    noticeable,
    oldestMessageId: 'oldest'
  })
}
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  scope = effectScope()
  setActivePinia(createPinia())
  const channels = useChannelsStore()
  channels.channelsMap.value.clear()
  channels.dmChannelsMap.value.clear()
  const store = useSubscriptionStore()
  store.unreadChannelsMap.value.clear()
  store.subscriptionMap.value.clear()
  store.threadSubscriptionMap.value.clear()
  useStarredChannels().starredChannelSet.value.clear()
  channels.channelsMap.value.set(parentId, { ...parent })
  channels.bothChannelsMapFetched.value = true
  useThreadsStore().setThread({ ...thread })
  unread(id)
})
afterEach(() => {
  scope.stop()
  vi.restoreAllMocks()
})

test('mixes channels and threads by activity and moves noticeable threads to mentions', () => {
  unread(parentId, 2)
  const { unreadChannels, noticeableChannels } = useChannelsWithNotification()
  expect(unreadChannels.value).toEqual([parent, thread])
  unread(id, 3)
  expect(unreadChannels.value).toEqual([thread, parent])
  unread(id, 4, true)
  expect(noticeableChannels.value).toEqual([thread])
  expect(unreadChannels.value).toEqual([parent])
})

test('prioritizes inherited notifications but never inherits parent stars', () => {
  const settings = useBrowserSettings()
  settings.prioritizeNotifiedChannel.value = true
  settings.prioritizeStarredChannel.value = true
  const other = { ...parent, id: 'other' }
  useChannelsStore().channelsMap.value.set(other.id, other)
  unread(other.id, 2)
  useStarredChannels().starredChannelSet.value.add(parentId)
  const { unreadChannels } = useChannelsWithNotification()
  expect(unreadChannels.value).toEqual([other, thread])
  const store = useSubscriptionStore()
  store.subscriptionMap.value.set(parentId, ChannelSubscribeLevel.notified)
  expect(unreadChannels.value).toEqual([thread, other])
  store.threadSubscriptionMap.value.set(id, ThreadSubscribeLevel.none)
  expect(unreadChannels.value).toEqual([other, thread])
})

test('keeps archived channels and threads in Home until their destination is unavailable', () => {
  const { unreadChannels, noticeableChannels, hasHomeNotification } =
    useChannelsWithNotification()
  const { channelsMap } = useChannelsStore()
  const archivedParent = { ...parent, archived: true }
  const archivedThread = { ...thread, archived: true }
  channelsMap.value.set(parentId, archivedParent)
  unread(parentId, 2)
  expect(unreadChannels.value).toEqual([archivedParent, thread])
  useSubscriptionStore().unreadChannelsMap.value.delete(parentId)
  useThreadsStore().setThread(archivedThread)
  expect(unreadChannels.value).toEqual([archivedThread])
  expect(hasHomeNotification.value).toBe(true)

  unread(id, 3, true)
  expect(unreadChannels.value).toEqual([])
  expect(noticeableChannels.value).toEqual([archivedThread])
  expect(hasHomeNotification.value).toBe(true)

  channelsMap.value.delete(parentId)
  expect(noticeableChannels.value).toEqual([])
  expect(hasHomeNotification.value).toBe(false)
  unread(id)
  expect(unreadChannels.value).toEqual([])
  expect(hasHomeNotification.value).toBe(false)
})

const homeIndicator = () => {
  const navigation = scope.run(useNavigationSelectorEntry)
  return () =>
    navigation?.entries.value.find(entry => entry.type === 'home')
      ?.hasNotification
}
test('navigation loads unknown threads before Home mounts and clears the indicator on read', async () => {
  useThreadsStore().threadsMap.value.clear()
  const fetch = vi.spyOn(apis, 'getChannel').mockResolvedValue({
    data: thread,
    status: 200,
    statusText: 'OK',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() }
  })
  const hasNotification = homeIndicator()
  expect(hasNotification()).toBe(false)
  await flushPromises()
  expect(fetch).toHaveBeenCalledWith(id)
  expect(hasNotification()).toBe(true)
  expect(useChannelsWithNotification().unreadChannels.value).toEqual([thread])
  useSubscriptionStore().unreadChannelsMap.value.clear()
  expect(hasNotification()).toBe(false)
})

test.each([403, 404])(
  'ignores unavailable threads (%i) and skips known channels and DMs',
  async status => {
    useThreadsStore().threadsMap.value.clear()
    useChannelsStore().dmChannelsMap.value.set(dm, { id: dm, userId: 'user' })
    unread(dm)
    unread(parentId)
    const fetch = vi.spyOn(apis, 'getChannel').mockRejectedValue(
      new AxiosError('missing', undefined, undefined, undefined, {
        data: null,
        status,
        statusText: 'missing',
        headers: {},
        config: { headers: new AxiosHeaders() }
      })
    )
    const indicator = homeIndicator()
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(id)
    expect(useChannelsWithNotification().unreadChannels.value).toEqual([parent])
    useSubscriptionStore().unreadChannelsMap.value.delete(parentId)
    expect(indicator()).toBe(false)
  }
)

test.each([false, true])(
  'renders a selected thread with its header icon and stable link (archived: %s)',
  archived => {
    useThreadsStore().setThread({ ...thread, archived })
    useMainViewStore().primaryView.value = { type: 'thread', channelId: id }
    const wrapper = shallowMount(ChannelElement, {
      props: {
        channel: {
          id,
          name: thread.name,
          active: true,
          archived,
          children: []
        },
        showShortenedPath: true
      },
      global: {
        provide: { [routerKey]: {} },
        mocks: { $boolAttr: Boolean },
        stubs: { RouterLink: RouterLinkStub }
      }
    })
    expect(wrapper.getComponent(ChannelElementIcon).props()).toMatchObject({
      isSelected: true,
      iconName: 'message-text-outline',
      isInactive: false,
      isIconMdi: true
    })
    expect(
      wrapper.getComponent(ChannelElementIcon).props('iconSize')
    ).toBeUndefined()
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toBe(
      '/channels/general/' + id
    )
    wrapper.unmount()
  }
)
