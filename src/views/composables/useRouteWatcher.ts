import { computed, reactive, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useQueryClient } from '@tanstack/vue-query'

import { useRenderKey } from '/@/composables/dom/useRenderKey'
import useNavigationController from '/@/composables/mainView/useNavigationController'
import useChannelPath from '/@/composables/useChannelPath'
import { useFileQuery } from '/@/composables/utils/useFileQuery'
import { useMessageQuery } from '/@/composables/utils/useMessageQuery'
import { setFallbackForNullishOrOnError } from '/@/lib/basic/fallback'
import { getFirstParam } from '/@/lib/basic/url'
import { fileMetaOptions } from '/@/queries/messageResources'
import router, {
  RouteName,
  constructChannelPath,
  constructFilesPath,
  fileQueryKey,
  isFileModalRoute
} from '/@/router'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelTree } from '/@/store/domain/channelTree'
import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useClipFoldersStore } from '/@/store/entities/clipFolders'
import { useMessagesStore } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useModalStore } from '/@/store/ui/modal'
import type { ChannelId } from '/@/types/entity-ids'

import { useChannelRouteSync } from './useChannelRouteSync'

type Views = 'none' | 'main' | 'not-found'

/**
 * URL の変更をメイン画面とファイルモーダルに反映
 *
 * ログイン確認後に `triggerRouteParamChange` を呼んで初回同期と以後の変更反映を開始
 */
const useRouteWatcher = () => {
  const route = useRoute()
  const {
    changePrimaryViewToChannel,
    changePrimaryViewToDM,
    changePrimaryViewToClip
  } = useMainViewStore()
  const queryClient = useQueryClient()
  const { fetchMessage } = useMessagesStore()
  const { channelPathStringToId, channelIdToLink } = useChannelPath()
  const { resolvedChannelId, isReplacingPath } = useChannelRouteSync()
  const { closeNav } = useNavigationController()
  const { syncFileModal, clearModalState } = useModalStore()
  const { getStartupChannelPath } = useBrowserSettings()
  const { channelTree } = useChannelTree()
  const {
    channelsMap,
    dmChannelsMap,
    userIdToDmChannelIdMap,
    waitForAvailable: waitForChannels,
    waitForChannelUpdates,
    fetchUserDMChannel
  } = useChannelsStore()
  const {
    usersMap,
    waitForAvailable: waitForUsers,
    ensureUserByName
  } = useUsersStore()
  const { ensureClipFolder } = useClipFoldersStore()
  const messageQuery = useMessageQuery()
  const fileQuery = useFileQuery()

  // ルート名とクエリを1つの computed にまとめ、同期の発火を1回にする
  const activeFileQuery = computed(() =>
    isFileModalRoute(route.name) ? fileQuery.value : undefined
  )

  let validatedFileId: string | undefined

  const state = reactive({
    currentRouteName: computed(() => route.name ?? ''),
    currentRouteParam: computed(
      (): string => state.idParam ?? state.channelParam ?? state.userParam ?? ''
    ),
    idParam: computed(() => getFirstParam(route.params['id'])),
    channelParam: computed(() => getFirstParam(route.params['channel'])),
    userParam: computed(() => getFirstParam(route.params['user'])),
    view: 'none' as Views,
    isInitialView: true
  })

  // 画面遷移後に古いハンドラが表示を上書きするのを防ぐため世代を記録
  // リダイレクト時は true を返して遷移先に初回表示の判定を委譲
  let screenRouteGeneration = 0

  const replaceWithStartupChannel = async (isStale: () => boolean) => {
    const startupChannelPath = await getStartupChannelPath()
    if (isStale()) return

    await router
      .replace({
        path: constructChannelPath(startupChannelPath),
        query: route.query
      })
      // 同じ場所に移動しようとした際のエラーを消す
      .catch(() => undefined)

    return true
  }

  /**
   * 初回一覧で見つからない遷移先を同期後に再解決
   *
   * 一覧の取得中に届いた作成・移動通知や起動時の再試行で遷移先が判明する場合がある
   */
  const resolveChannelAfterSync = async <T>(
    resolve: () => T | null,
    isStale: () => boolean
  ) => {
    await waitForChannels()
    if (isStale()) return

    const result = resolve()
    if (result !== null) return result

    await channelStartup
    if (isStale()) return

    await waitForChannelUpdates()
    if (isStale()) return

    return resolve()
  }

  const resolveLinkedChannel = async (
    id: ChannelId,
    isStale: () => boolean
  ) => {
    const channel = await resolveChannelAfterSync(
      () => channelsMap.value.get(id) ?? dmChannelsMap.value.get(id) ?? null,
      isStale
    )
    if (!channel || isStale()) return

    // DM の遷移先には相手のユーザー名が必要
    if ('userId' in channel) await waitForUsers()

    return channel
  }

  const onRouteChangedToChannel = async (isStale: () => boolean) => {
    const pathOrId = state.channelParam ?? ''
    const id = await resolveChannelAfterSync(() => {
      if (channelsMap.value.has(pathOrId)) return pathOrId

      return setFallbackForNullishOrOnError(null).exec(() =>
        channelPathStringToId(pathOrId)
      )
    }, isStale)
    if (isStale()) return
    if (channelTree.value.children.length === 0) return

    if (!id) {
      return replaceWithStartupChannel(isStale)
    }

    if (channelsMap.value.has(pathOrId)) {
      await router.replace({
        path: channelIdToLink(id) as string,
        query: route.query,
        hash: route.hash
      })
      return true
    }

    changePrimaryViewToChannel({
      channelId: id,
      entryMessageId: messageQuery.value
    })

    resolvedChannelId.value = id
    state.view = 'main'
  }

  const onRouteChangedToUser = async (isStale: () => boolean) => {
    try {
      const user = await ensureUserByName(state.currentRouteParam)
      if (isStale()) return

      if (!user) throw new Error('user not found')

      const dmChannelId =
        userIdToDmChannelIdMap.value.get(user.id) ??
        (await fetchUserDMChannel(user.id))
      if (isStale()) return

      if (!dmChannelId) throw new Error('failed to fetch DM channel ID')

      changePrimaryViewToDM({
        channelId: dmChannelId,
        userName: user.name,
        entryMessageId: messageQuery.value
      })
      state.view = 'main'
    } catch {
      if (isStale()) return

      state.view = 'not-found'
      return
    }
  }

  const onRouteChangedToClipFolders = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const id = state.idParam!
    const clipFolder = await ensureClipFolder(id)
    if (isStale()) return

    if (!clipFolder) {
      state.view = 'not-found'
      return
    }
    changePrimaryViewToClip({ clipFolderId: id })
    state.view = 'main'
  }

  // `/files/:id` は対象チャンネルの `?file={UUID}` へリダイレクトする
  const onRouteChangedToFile = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const fileId = state.idParam!
    const file = await queryClient
      .query(fileMetaOptions(fileId))
      .catch(() => undefined)
    if (isStale()) return

    if (!file) {
      state.view = 'not-found'
      return
    }

    const channel = file.channelId
      ? await resolveLinkedChannel(file.channelId, isStale)
      : undefined
    if (isStale()) return

    const link =
      channel &&
      setFallbackForNullishOrOnError(null).exec(() =>
        channelIdToLink(channel.id)
      )
    const path = link ?? constructChannelPath(await getStartupChannelPath())

    if (isStale()) return
    if (channelTree.value.children.length === 0) return

    await router
      .replace({
        path,
        query: { ...route.query, [fileQueryKey]: fileId },
        hash: route.hash
      })
      .catch(() => undefined)

    // state.view はリダイレクト先に任せる
    // (DM ではユーザー取得を待つ間に MainView がマウントされてしまうため)
    return true
  }

  const onRouteChangedToMessage = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const message = await fetchMessage({ messageId: state.idParam! })
    if (isStale()) return

    if (!message?.channelId) {
      state.view = 'not-found'
      return
    }

    const channel = await resolveLinkedChannel(message.channelId, isStale)
    if (isStale()) return
    if (channelTree.value.children.length === 0) return

    if (!channel) {
      state.view = 'not-found'
      return
    }

    const query = { ...route.query, message: message.id }
    if ('userId' in channel) {
      const user = usersMap.value.get(channel.userId)
      await router
        .replace({
          name: RouteName.User,
          params: { user: user?.name ?? '' },
          query
        })
        .catch(() => undefined)
    } else {
      // 階層区切りの / がエンコードされるのを防ぐためパスを直接指定 (#1611)
      await router
        .replace({ path: channelIdToLink(channel.id) as string, query })
        .catch(() => undefined)
    }

    useRenderKey('messages').refresh()
    return true
  }

  type ScreenRoute = readonly [
    routeName: string | symbol,
    routeParam: string,
    messageQuery: string | undefined
  ]

  // `?file=` の着脱で再読み込みが走らないよう、クエリは `message` のみに絞る
  const onScreenRouteChange = async (
    [routeName, routeParam, message]: ScreenRoute,
    [prevRouteName, prevRouteParam, prevMessage]: ScreenRoute
  ) => {
    if (
      !state.isInitialView &&
      routeName === prevRouteName &&
      routeParam === prevRouteParam &&
      message === prevMessage
    ) {
      return
    }

    // 改名による URL の置換では表示中のメッセージ位置を維持
    if (
      routeName === RouteName.Channel &&
      isReplacingPath(routeParam) &&
      message === prevMessage
    ) {
      return
    }

    resolvedChannelId.value = undefined
    const generation = ++screenRouteGeneration
    const isStale = () => generation !== screenRouteGeneration

    let redirected: boolean | undefined

    switch (routeName) {
      case RouteName.Index:
        redirected = await replaceWithStartupChannel(isStale)
        break
      case RouteName.Channel:
        redirected = await onRouteChangedToChannel(isStale)
        break
      case RouteName.User:
        await onRouteChangedToUser(isStale)
        break
      case RouteName.ClipFolders:
        await onRouteChangedToClipFolders(isStale)
        break
      case RouteName.File:
        redirected = await onRouteChangedToFile(isStale)
        break
      case RouteName.Message:
        redirected = await onRouteChangedToMessage(isStale)
        break
      default:
        // MainPage 以外では初回表示判定を進めない
        // (ログイン後に戻った先で初回表示として扱えるようにする)
        return
    }

    if (isStale()) {
      return
    }

    if (redirected) {
      return
    }

    if (state.isInitialView) {
      if (!activeFileQuery.value) {
        clearModalState()
      }
      state.isInitialView = false
    }

    // replace で消えた modalState を復元するため確認済みのファイルを再同期
    if (!activeFileQuery.value || activeFileQuery.value === validatedFileId) {
      syncFileModal(activeFileQuery.value)
    }

    closeNav()
  }

  // MainPage との二重同期や 401 による `?file=` の消失を防ぐため
  // ログイン確認後に trigger から初回同期を開始
  let channelStartup: Promise<void> | undefined

  const { authenticatedUserId } = useMeStore()

  watch(
    authenticatedUserId,
    (_, previous) => {
      if (!previous) return

      screenRouteGeneration++
      resolvedChannelId.value = undefined
      channelStartup = undefined
      validatedFileId = undefined
      state.isInitialView = true
      state.view = 'none'
    },
    { flush: 'sync' }
  )

  const onFileQueryChange = async (fileId: string | undefined) => {
    if (!fileId) {
      syncFileModal(undefined)
      return
    }

    // 存在しないファイルでモーダルが一瞬開くのを防ぐため先に存在確認
    const file = await queryClient
      .query(fileMetaOptions(fileId))
      .catch(() => undefined)
    if (activeFileQuery.value !== fileId) {
      return
    }

    if (!file) {
      // 戻る操作で同じ無効なファイルを開くのを防ぐため履歴を置換
      await router.replace(constructFilesPath(fileId)).catch(() => undefined)
      return
    }

    validatedFileId = fileId
    syncFileModal(fileId)
  }

  watch<ScreenRoute>(
    () =>
      [
        state.currentRouteName,
        state.currentRouteParam,
        messageQuery.value
      ] as const,
    (route, prevRoute) => {
      if (!channelStartup) return

      onScreenRouteChange(route, prevRoute)
    }
  )

  watch(activeFileQuery, fileId => {
    if (!channelStartup) return

    onFileQueryChange(fileId)
  })

  const triggerRouteParamChange = (startup: Promise<void>) => {
    channelStartup = startup

    onFileQueryChange(activeFileQuery.value)
    onScreenRouteChange(
      [state.currentRouteName, state.currentRouteParam, messageQuery.value],
      ['', '', undefined]
    )
  }

  return {
    routeWatcherState: state,
    triggerRouteParamChange
  }
}

export default useRouteWatcher
