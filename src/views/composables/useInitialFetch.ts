import { onScopeDispose, watch } from 'vue'
import { useRoute } from 'vue-router'

import { prepareMarkdown } from '/@/lib/markdown/markdown'
import { wsListener } from '/@/lib/websocket'
import { RouteName } from '/@/router'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'
import { useMeStore } from '/@/store/domain/me'
import { useRoomsStore } from '/@/store/domain/rooms'
import { useStampHistory } from '/@/store/domain/stampHistory'
import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useViewStatesStore } from '/@/store/domain/viewStates'
import { useChannelsStore } from '/@/store/entities/channels'
import { useClipFoldersStore } from '/@/store/entities/clipFolders'
import { useGroupsStore } from '/@/store/entities/groups'
import { useStampPalettesStore } from '/@/store/entities/stampPalettes'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

import useRequireLogin from './useRequireLogin'

const useInitialFetch = (afterLoginCheck: () => void) => {
  const route = useRoute()
  const { prefetchLatest } = useChannelMessagesCache()
  const { authenticatedUserId } = useMeStore()
  const { preferredChannelId } = useBrowserSettings()
  const { fetchUsers } = useUsersStore()
  const { fetchUserGroups } = useGroupsStore()
  const { fetchChannels } = useChannelsStore()
  const { fetchStamps } = useStampsStore()
  const { fetchStampPalettes } = useStampPalettesStore()
  const { fetchClipFolders } = useClipFoldersStore()
  const { fetchUnreadChannels, fetchSubscriptions } = useSubscriptionStore()
  const { fetchViewStates } = useViewStatesStore()
  const { fetchStampHistory } = useStampHistory()
  const { fetchStampRecommendations } = useStampRecommendations()
  const { fetchStarredChannels } = useStarredChannels()
  const { fetchRooms } = useRoomsStore()

  // 本文の Markdown 描画にはユーザー・グループ・スタンプも必要。
  const immediate = [
    fetchChannels,
    fetchUsers,
    fetchUserGroups,
    fetchStamps,
    prepareMarkdown,
    fetchUnreadChannels,
    fetchSubscriptions,
    fetchViewStates
  ]
  const background = [
    fetchStarredChannels,
    fetchClipFolders,
    fetchRooms,
    fetchStampHistory,
    fetchStampRecommendations,
    fetchStampPalettes
  ]

  const start = (tasks: (() => Promise<void>)[]) => {
    for (const fetch of tasks) {
      // eslint-disable-next-line no-console
      void fetch().catch(console.error)
    }
  }

  let initialized = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    wsListener.off('ready', runBackground)
  }

  const runBackground = () => {
    cancel()
    start(background)
  }

  onScopeDispose(cancel)

  const initialize = () => {
    if (initialized) return
    initialized = true

    if (
      route.name === RouteName.Index &&
      !route.query['message'] &&
      preferredChannelId.value
    ) {
      void prefetchLatest(preferredChannelId.value)
    }

    start(immediate)
    if (route.name === RouteName.ClipFolders) start([fetchClipFolders])

    // WS が使えない環境でも初期表示に不要な一覧を取得する。
    wsListener.on('ready', runBackground)
    timer = setTimeout(runBackground, 500)
    afterLoginCheck()
  }

  watch(
    authenticatedUserId,
    (userId, previous) => {
      const wasInitialized = initialized
      cancel()
      initialized = false

      // 別タブでのアカウント切り替えはルート遷移を伴わない。
      if (wasInitialized && previous && userId) initialize()
    },
    { flush: 'sync' }
  )

  useRequireLogin(initialize)
}

export default useInitialFetch
