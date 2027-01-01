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
  const { closeNav } = useNavigationController()
  const { syncFileModal, clearModalState } = useModalStore()
  const { getStartupChannelId, getStartupChannelPath } = useBrowserSettings()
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

  const onRouteChangedToChannel = async (isStale: () => boolean) => {
    // チャンネルIDをチャンネルパスに変換するのに必要
    await waitForChannels()
    if (isStale()) return

    const pathOrId = state.channelParam ?? ''
    const resolveId = () => {
      if (channelsMap.value.has(pathOrId)) return pathOrId

      return setFallbackForNullishOrOnError(null).exec(() =>
        channelPathStringToId(pathOrId)
      )
    }

    let id = resolveId()
    if (!id) {
      // 再試行で遷移先を解決できる場合があるため起動時の取得完了まで保留
      await channelStartup
      if (isStale()) return

      // 作成や移動の通知が一覧を追い越した場合に遷移先を見失うのを防止
      await waitForChannelUpdates()
      if (isStale()) return

      id = resolveId()
    }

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

    // チャンネルIDをチャンネルパスに変換するのに必要
    await waitForChannels()
    if (isStale()) return

    if (channelTree.value.children.length === 0) {
      return
    }

    const channelId = file.channelId ?? (await getStartupChannelId())

    if (dmChannelsMap.value.has(channelId)) {
      // ユーザーIDからユーザー名への変換に必要
      await waitForUsers()
    }

    const link = setFallbackForNullishOrOnError(null).exec(() =>
      channelIdToLink(channelId)
    )
    const path = link ?? constructChannelPath(await getStartupChannelPath())

    if (isStale()) return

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

    const channelId = message.channelId

    // チャンネルIDをチャンネルパスに変換するのに必要
    await waitForChannels()
    if (isStale()) return

    if (channelTree.value.children.length === 0) {
      return
    }

    const query = { ...route.query, message: message.id }
    if (channelsMap.value.has(channelId)) {
      // paramsでchannelPathを指定すると/がエンコードされてバグる
      // https://github.com/traPtitech/traQ_S-UI/issues/1611
      await router
        .replace({
          path: channelIdToLink(message.channelId) as string,
          query
        })
        .catch(() => undefined)
    } else if (dmChannelsMap.value.has(channelId)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const dmChannel = dmChannelsMap.value.get(channelId)!
      // ユーザーIDからユーザー名への変換に必要
      await waitForUsers()
      if (isStale()) return

      const user = usersMap.value.get(dmChannel.userId)
      await router
        .replace({
          name: RouteName.User,
          params: { user: user?.name ?? '' },
          query
        })
        .catch(() => undefined)
    } else {
      // チャンネルがなかった
      state.view = 'not-found'
      return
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
