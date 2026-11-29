import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'
import { useUsersStore } from '/@/store/entities/users'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type {
  ChannelId,
  ClipFolderId,
  DMChannelId,
  MessageId,
  ThreadChannelId
} from '/@/types/entity-ids'

interface ViewInformationBase {
  type: string
}
export type PrimaryViewInformation =
  ChannelView | ClipsView | DMView | ThreadView | ThreadDraftView
export type SecondaryViewInformation = QallView
export type ViewInformation = ChannelView | QallView | ClipsView | DMView

export type LayoutType = 'single' | 'split' | 'split-reverse'

export interface ChannelView extends ViewInformationBase {
  type: 'channel'
  channelId: ChannelId
  entryMessageId?: MessageId
}
export interface QallView extends ViewInformationBase {
  type: 'qall'
}
export interface ClipsView extends ViewInformationBase {
  type: 'clips'
  clipFolderId: ClipFolderId
}
export interface DMView extends ViewInformationBase {
  type: 'dm'
  channelId: DMChannelId
  userName: string
  entryMessageId?: MessageId
}

export interface ThreadView extends ViewInformationBase {
  type: 'thread'
  channelId: ThreadChannelId
  entryMessageId?: MessageId
}

interface ThreadDraftView extends ViewInformationBase {
  type: 'thread-draft'
  channelId: ChannelId
  parentMessageId: MessageId
  title?: string
}

/**
 * ナビゲーションとサイドバーの表示状態を表すステートマシンの状態
 *
 * SEE: https://github.com/traPtitech/traQ_S-UI/pull/321#discussion_r410817394
 */
export enum MainViewComponentState {
  Hidden = 'hidden',
  SidebarAppearing = 'sidebar-appearing',
  SidebarAppearingAuto = 'sidebar-appearing-auto',
  SidebarAppearingWaitingTouchEnd = 'sidebar-appearing-waiting-touch-end',
  SidebarDisappearing = 'sidebar-disappearing',
  SidebarDisappearingAuto = 'sidebar-disappearing-auto',
  SidebarDisappearingWaitingTouchEnd = 'sidebar-disappearing-waiting-touch-end',
  SidebarShown = 'sidebar-shown',
  NavAppearing = 'nav-appearing',
  NavAppearingAuto = 'nav-appearing-auto',
  NavAppearingWaitingTouchEnd = 'nav-appearing-waiting-touch-end',
  NavDisappearing = 'nav-disappearing',
  NavDisappearingAuto = 'nav-disappearing-auto',
  NavDisappearingWaitingTouchEnd = 'nav-disappearing-waiting-touch-end',
  NavShown = 'nav-shown'
}

export type HeaderStyle = 'default' | 'dark'

const useMainViewStorePinia = defineStore('ui/mainView', () => {
  const { lastOpenChannelId } = useBrowserSettings()
  const channelsStore = useChannelsStore()
  const usersStore = useUsersStore()

  const layout = ref<LayoutType>('single')

  const currentMainViewComponentState = ref(MainViewComponentState.Hidden)
  const isSidebarOpen = computed(
    () =>
      currentMainViewComponentState.value ===
      MainViewComponentState.SidebarShown
  )
  const isNavOpen = computed(
    () =>
      currentMainViewComponentState.value === MainViewComponentState.NavShown
  )
  const isNoComponentOpen = computed(
    () => currentMainViewComponentState.value === MainViewComponentState.Hidden
  )

  const lastScrollPosition = ref(0)
  const primaryView = ref<PrimaryViewInformation>({
    type: 'channel',
    channelId: ''
  })
  const secondaryView = ref<SecondaryViewInformation>()

  const headerStyle = computed((): HeaderStyle => {
    if (
      layout.value === 'split-reverse' &&
      secondaryView.value?.type === 'qall'
    ) {
      return 'dark'
    }
    return 'default'
  })

  const resolveChannelView = async ({
    channelId,
    entryMessageId
  }: {
    channelId: ChannelId | ThreadChannelId | DMChannelId
    entryMessageId?: MessageId
  }) => {
    const DMChannel = channelsStore.dmChannelsMap.value.get(channelId)
    if (DMChannel) {
      const user = await usersStore.fetchUser({
        userId: DMChannel.userId,
        cacheStrategy: 'useCache'
      })
      if (!user) {
        throw new Error('user not found')
      }

      return {
        type: 'dm' as const,
        channelId,
        entryMessageId,
        userName: user.name
      }
    }
    if (!channelsStore.channelsMap.value.has(channelId)) {
      const thread = await useThreadsStore().fetchThread(channelId, {
        force: true
      })
      if (!thread) throw new Error('thread not found')
      return { type: 'thread' as const, channelId, entryMessageId }
    }
    return { type: 'channel' as const, channelId, entryMessageId }
  }

  const changePrimaryViewToChannel = ({
    channelId,
    entryMessageId
  }: {
    channelId: ChannelId | DMChannelId
    entryMessageId?: MessageId
  }) => {
    primaryView.value = {
      type: 'channel',
      channelId,
      entryMessageId
    }

    // 通常のチャンネルは最後に開いたチャンネルとして保持
    if (channelsStore.channelsMap.value.has(channelId)) {
      lastOpenChannelId.value = channelId
    }
  }

  const changePrimaryViewToThread = ({
    channelId,
    entryMessageId
  }: {
    channelId: ThreadChannelId
    entryMessageId?: MessageId
  }) => {
    primaryView.value = {
      type: 'thread',
      channelId,
      entryMessageId
    }
  }

  const changePrimaryViewToDM = ({
    channelId,
    userName,
    entryMessageId
  }: {
    channelId: DMChannelId
    userName: string
    entryMessageId?: MessageId
  }) => {
    primaryView.value = {
      type: 'dm',
      channelId,
      userName,
      entryMessageId
    }
  }

  const changePrimaryViewToClip = ({
    clipFolderId
  }: {
    clipFolderId: ClipFolderId
  }) => {
    primaryView.value = {
      type: 'clips',
      clipFolderId
    }
  }

  return {
    layout,
    isSidebarOpen,
    isNavOpen,
    isNoComponentOpen,
    currentMainViewComponentState,
    lastScrollPosition,
    primaryView,
    secondaryView,
    headerStyle,

    resolveChannelView,
    changePrimaryViewToChannel,
    changePrimaryViewToThread,
    changePrimaryViewToDM,
    changePrimaryViewToClip
  }
})

export const useMainViewStore = convertToRefsStore(useMainViewStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useMainViewStorePinia, import.meta.hot)
  )
}
