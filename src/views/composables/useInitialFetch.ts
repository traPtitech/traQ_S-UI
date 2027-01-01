import { computed } from 'vue'
import { useRoute } from 'vue-router'

import { prepareMarkdown } from '/@/lib/markdown/markdown'
import { wsListener } from '/@/lib/websocket'
import { RouteName } from '/@/router'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelMessagesCache } from '/@/store/domain/channelMessagesCache'
import { useRoomsStore } from '/@/store/domain/rooms'
import { useStarredChannels } from '/@/store/domain/starredChannels'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useUnreadStore } from '/@/store/domain/unread'
import { useViewStatesStore } from '/@/store/domain/viewStates'
import { useClipFoldersStore } from '/@/store/entities/clipFolders'

import { usePostMessageTasks } from './usePostMessageTasks'
import { useStartupSession } from './useStartupSession'
import { useStartupTasks } from './useStartupTasks'

/**
 * ログイン確認後に初期表示用とバックグラウンド用のデータ取得を段階的に開始
 *
 * 必要なデータの到着は各画面で待つ
 *
 * @param afterLoginCheck 初回取得の開始直後に呼ぶ画面初期化処理
 */
const useInitialFetch = (
  afterLoginCheck: (channelStartup: Promise<void>) => void
) => {
  const route = useRoute()
  const { prefetchLatest } = useChannelMessagesCache()
  const { preferredChannelId } = useBrowserSettings()
  const { ensureClipFolders, refreshClipFolders } = useClipFoldersStore()
  const { ensureUnreadChannels, refreshUnreadChannels } = useUnreadStore()
  const { ensureSubscriptions, refreshSubscriptions } = useSubscriptionStore()
  const { ensureViewStates, refreshViewStates } = useViewStatesStore()
  const { ensureStarredChannels, refreshStarredChannels } = useStarredChannels()
  const { ensureRooms, refreshRooms } = useRoomsStore()

  const tasks = useStartupTasks()
  const { start, waitForCompletion, retryFailed, isFailed } = tasks
  const { channels, posting, picker } = usePostMessageTasks(tasks)
  const clips = { start: ensureClipFolders, retry: refreshClipFolders }

  const markdown = { start: prepareMarkdown, retry: prepareMarkdown }
  const immediate = [
    ...posting,
    markdown,
    { start: ensureUnreadChannels, retry: refreshUnreadChannels },
    { start: ensureSubscriptions, retry: refreshSubscriptions },
    { start: ensureViewStates, retry: refreshViewStates }
  ]
  const background = [
    { start: ensureStarredChannels, retry: refreshStarredChannels },
    clips,
    { start: ensureRooms, retry: refreshRooms },
    ...picker
  ]

  const hasStartupError = computed(
    () =>
      posting.some(isFailed) ||
      isFailed(markdown) ||
      (route.name === RouteName.ClipFolders && isFailed(clips))
  )

  useStartupSession(tasks, () => {
    if (
      route.name === RouteName.Index &&
      !route.query['message'] &&
      preferredChannelId.value
    ) {
      void prefetchLatest(preferredChannelId.value)
    }

    start(immediate)
    if (route.name === RouteName.ClipFolders) start([clips])

    const cancelBackground = () => {
      clearTimeout(timer)
      wsListener.off('ready', runBackground)
    }

    const runBackground = () => {
      cancelBackground()
      start(background)
    }

    // WS の接続が遅れた場合もタイマーでバックグラウンド取得を開始
    const timer = setTimeout(runBackground, 500)
    wsListener.on('ready', runBackground)
    afterLoginCheck(waitForCompletion(channels))

    return cancelBackground
  })

  return { hasStartupError, retryFailed }
}

export default useInitialFetch
