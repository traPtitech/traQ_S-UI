<template>
  <div
    :class="$style.harness"
    :style="{ '--harness-width': view === 'groups' ? '100%' : `${width}px` }"
  >
    <div
      v-show="visible"
      :key="generation"
      data-testid="panel"
      :data-route-path="route.path"
      :class="$style.panel"
    >
      <ChannelMessages
        v-if="view === 'channel'"
        channel-id="test"
        :entry-message-id="entry"
      />
      <KeepAlive v-else-if="view === 'messages'">
        <NativeMessageList
          v-if="messagesActive"
          :message-ids="messageIds"
          :retained-id="retainedId"
          :entry-message-id="entry"
          synchronized
          has-older
          :has-newer="false"
          :busy="false"
          @load="loads++"
        >
          <template #default="{ messageId }">
            <div
              :style="{ height: 60 + (Number(messageId) % 3) * 12 + 'px' }"
              :data-loads="loads"
            >
              {{ messageId }}
            </div>
          </template>
        </NativeMessageList>
      </KeepAlive>
      <RouterView v-else-if="view === 'groups'" />
      <NavigationContent
        v-else-if="view === 'channels' || view === 'home'"
        :current-navigation="view"
        data-testid="navigation-content"
      />
      <div
        v-else
        ref="scrollElement"
        data-testid="tree-scroll"
        :class="$style.scroller"
      >
        <div data-testid="tree-header" :style="{ height: `${headerHeight}px` }">
          Channels
        </div>
        <ChannelTree
          :channels="roots"
          :scroll-element="scrollElement"
          :scroll-margin="headerHeight"
          :show-topic="showTopics"
          show-shortened-path
        />
      </div>
    </div>
    <div
      v-if="shouldShowModal && currentModal?.type === 'group-create'"
      :class="$style.modal"
    >
      <GroupCreateModal />
    </div>
  </div>
</template>

<script setup lang="ts">
import { UserPermission } from '@traptitech/traq'

import { computed, nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import type { Emitter } from 'mitt'

import ChannelMessages from '/@/components/Main/MainView/MessagesScroller/ChannelMessages.vue'
import NativeMessageList from '/@/components/Main/MainView/MessagesScroller/NativeMessageList.vue'
import ChannelTree from '/@/components/Main/NavigationBar/ChannelList/ChannelTree.vue'
import NavigationContent from '/@/components/Main/NavigationBar/NavigationContent.vue'
import { provideNavigationVisibility } from '/@/components/Main/NavigationBar/composables/useNavigationVisibility'
import GroupCreateModal from '/@/components/Modal/GroupCreateModal/GroupCreateModal.vue'
import { constructTreeFromIds, rootChannelId } from '/@/lib/channelTree'
import { isWebKit } from '/@/lib/dom/browser'
import { renderInline } from '/@/lib/markdown/markdown'
import { resolveTheme } from '/@/lib/theme/resolve'
import { getThemeVariables } from '/@/lib/theme/variables'
import { wsListener } from '/@/lib/websocket'
import { groupsPath } from '/@/router/groups'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import {
  featureFlagDescriptions,
  useFeatureFlagSettings
} from '/@/store/app/featureFlagSettings'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'
import { useMeStore } from '/@/store/domain/me'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useUnreadStore } from '/@/store/domain/unread'
import { useViewStateSenderStore } from '/@/store/domain/viewStateSenderStore'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import { entityMitt } from '/@/store/entities/mitt'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'
import { useModalStore } from '/@/store/ui/modal'

import { createChannels, createGroups, flatId } from './data'
import type { ChannelFixture } from './harness'

const theme = getThemeVariables(resolveTheme(window.defaultLightTheme))

for (const [property, value] of Object.entries(theme)) {
  document.documentElement.style.setProperty(property, value)
}

document.body.style.setProperty(
  '--contain-strict',
  isWebKit() ? 'inline-size layout paint style' : 'strict'
)

const { channelsMap, available: channelsAvailable } = useChannelsStore()
channelsAvailable.value = true

const settings = useBrowserSettings()
const { subscriptionMap } = useSubscriptionStore()
const { unreadChannelsMap, available: unreadChannelsAvailable } =
  useUnreadStore()
const { visibleLatest } = useViewStateSenderStore()
const { starredChannelSet } = useStarredChannels()
// フラグの提供期間に依存せず両方の表示を検証する。
featureFlagDescriptions.message_scroll_anchor.endAt.setFullYear(9999)
const { updateFeatureFlagStatus } = useFeatureFlagSettings()
const { detail: myDetail, fetchMe } = useMeStore()
const { shouldShowModal, currentState: currentModal } = useModalStore()
const route = useRoute()
const router = useRouter()

const generation = ref(0)
const view = ref<ChannelFixture['view'] | 'groups' | 'messages' | 'channel'>(
  'channels'
)
const messagesActive = ref(true)
const messageIds = ref<string[]>([])
const retainedId = ref<string>()
const entry = ref<string>()
const loads = ref(0)
const width = ref(320)
const visible = ref(true)
provideNavigationVisibility(visible)

const showTopics = ref(true)
const headerHeight = ref(100)
const scrollElement = ref<HTMLElement | null>(null)

const roots = computed(() =>
  constructTreeFromIds(
    [...channelsMap.value.values()]
      .filter(c => c.parentId === rootChannelId)
      .map(c => c.id),
    channelsMap.value
  )
)

const { usersMap, ensure: ensureUsers } = useUsersStore()
const { userGroupsMap, ensure: ensureUserGroups } = useGroupsStore()

const ready = Promise.all([
  ensureUsers(),
  ensureUserGroups(),
  useStampsStore().ensure(),
  fetchMe()
]).then(async () => {
  // 実際の起動順に合わせ、チャンネル検索の前に Markdown レンダラーを初期化する。
  // 各トピックの非同期描画による高さの変化もテスト対象に含める。
  await renderInline('')
})

const setUnread = async (count: number) => {
  unreadChannelsMap.value = new Map(
    Array.from({ length: count }, (_, index) => {
      const id = flatId(index + 1)

      return [
        id,
        {
          channelId: id,
          count: 1,
          noticeable: index % 2 === 0,
          since: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          oldestMessageId: 'message-id'
        }
      ]
    })
  )

  await nextTick()
}

const socketEvents = wsListener as typeof wsListener &
  Emitter<{
    open: void
    ready: void
  }>

window.virtualScrollHarness = {
  ready,
  setVirtualTimeline: enabled =>
    updateFeatureFlagStatus('message_scroll_anchor', enabled),
  isMonitoring: () => [...visibleLatest.value.values()].includes('test'),

  async load(fixture = {}) {
    await ready

    const data = createChannels(fixture)
    channelsMap.value = new Map(data.map(c => [c.id, c]))
    subscriptionMap.value.clear()
    for (const channel of data) subscriptionMap.value.set(channel.id, 1)
    starredChannelSet.value = new Set(fixture.starredChannelIds)

    settings.filterStarChannel.value = false
    settings.showArchivedChannels.value = false

    if (myDetail.value) {
      myDetail.value = { ...myDetail.value, homeChannel: data[0]?.id ?? null }
    }

    entityMitt.emit('setChannels')
    await setUnread(0)

    view.value = fixture.view ?? 'channels'
    showTopics.value = fixture.topics ?? true
    visible.value = true
    headerHeight.value = 100
    width.value = 320
    generation.value++

    await nextTick()
  },

  setChannelUnread(id) {
    const since = new Date(id * 1000).toISOString()
    unreadChannelsMap.value.set('test', {
      channelId: 'test',
      count: 1,
      oldestMessageId: String(id),
      since,
      updatedAt: since,
      noticeable: false
    })
  },

  signalSocketOpen: () => socketEvents.emit('open'),
  signalSocketReady: () => socketEvents.emit('ready'),

  prefetchChannel() {
    void useChannelMessagesCache().prefetchLatest('test')
  },

  receiveMessage(message) {
    useMessagesStore().extendMessagesMap([message])
    messageMitt.emit('addMessage', {
      message,
      isCiting: false,
      sequence: Number(message.id)
    })
  },

  async loadChannel(id, enabled = true) {
    await updateFeatureFlagStatus('message_scroll_anchor', enabled)
    unreadChannelsAvailable.value = true
    if (!myDetail.value) throw new Error('Missing user')
    usersMap.value.set('me', myDetail.value)
    window.virtualScrollHarness.setChannelUnread(30)
    entry.value = id
    view.value = 'channel'
    generation.value++
    await nextTick()
  },

  async loadMessages(start, count, id) {
    entry.value = id
    loads.value = 0
    view.value = 'messages'
    generation.value++
    await window.virtualScrollHarness.setMessages(start, count)
  },
  async setRetainedId(id) {
    retainedId.value = id
    await nextTick()
  },
  async setMessages(start, count) {
    messageIds.value = Array.from({ length: count }, (_, i) =>
      String(start + i)
    )
    await nextTick()
  },
  async setMessagesActive(active) {
    messagesActive.value = active
    await nextTick()
  },
  async deleteMessage(id) {
    messageIds.value = messageIds.value.filter(item => item !== id)
    await nextTick()
  },
  async loadGroups({ managesAllGroups = true, path = groupsPath } = {}) {
    await ready
    if (!myDetail.value) throw new Error('Missing logged-in user')

    myDetail.value = {
      ...myDetail.value,
      permissions: managesAllGroups ? [UserPermission.AllUserGroupsAdmin] : []
    }
    userGroupsMap.value = new Map(
      createGroups().map(group => [group.id, group])
    )

    await router.replace(path)
    view.value = 'groups'
    generation.value++

    await nextTick()
  },

  async renameGroup(id, name) {
    const groups = userGroupsMap.value
    const group = groups.get(id)
    if (!group) throw new Error(`Unknown group: ${id}`)

    groups.set(id, { ...group, name })
    await nextTick()
  },

  async setTopic(id, topic) {
    const channel = channelsMap.value.get(id)
    if (!channel) throw new Error(`Unknown channel: ${id}`)

    channel.topic = topic
    await nextTick()
  },

  async setVisible(value) {
    visible.value = value
    await nextTick()
  },

  async setWidth(value) {
    width.value = value
    await nextTick()
  },

  async setHeaderHeight(value) {
    headerHeight.value = value
    await nextTick()
  },

  setUnread
}
</script>

<style lang="scss" module>
@use '/@/components/Main/NavigationBar/channel-list-layout' as *;

:global(html),
:global(body),
:global(#app) {
  height: 100%;
  overflow: hidden;
}

.harness {
  --panel-width: min(100vw, var(--harness-width));
  --navigation-content-width: calc(var(--panel-width) - 24px);

  width: var(--panel-width);
  padding: 12px;
  height: 100%;
  background: var(--theme-background-secondary-default);
}

.panel {
  height: min(600px, calc(100dvh - 24px));
  background: var(--theme-background-primary-default);
}

.modal {
  position: fixed;
  inset: 0;
  z-index: 1;
  display: grid;
  place-items: center;
}

.scroller {
  @include channel-list-layout;

  height: 100%;
  overflow-y: auto;
  padding-bottom: 24px;
  scrollbar-gutter: stable;
}
</style>
