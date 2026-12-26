import { computed, reactive, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useRenderKey } from '/@/composables/dom/useRenderKey'
import useNavigationController from '/@/composables/mainView/useNavigationController'
import useChannelPath from '/@/composables/useChannelPath'
import { useFileQuery } from '/@/composables/utils/useFileQuery'
import { useMessageQuery } from '/@/composables/utils/useMessageQuery'
import { setFallbackForNullishOrOnError } from '/@/lib/basic/fallback'
import { getFirstParam } from '/@/lib/basic/url'
import router, {
  RouteName,
  constructChannelPath,
  constructFilesPath,
  fileQueryKey,
  isFileModalRoute
} from '/@/router'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelTree } from '/@/store/domain/channelTree'
import { useChannelsStore } from '/@/store/entities/channels'
import { useClipFoldersStore } from '/@/store/entities/clipFolders'
import { useMessagesStore } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useModalStore } from '/@/store/ui/modal'

type Views = 'none' | 'main' | 'not-found'

const useRouteWatcher = () => {
  const route = useRoute()
  const {
    changePrimaryViewToChannel,
    changePrimaryViewToDM,
    changePrimaryViewToClip
  } = useMainViewStore()
  const { fetchMessage, fetchFileMetaData } = useMessagesStore()
  const { channelPathStringToId, channelIdToLink } = useChannelPath()
  const { closeNav } = useNavigationController()
  const { isOnInitialModalRoute, syncFileModal, clearModalState } =
    useModalStore()
  const { getStartupChannelId, getStartupChannelPath } = useBrowserSettings()
  const { channelTree } = useChannelTree()
  const {
    channelsMap,
    dmChannelsMap,
    userIdToDmChannelIdMap,
    bothChannelsMapInitialFetchPromise,
    fetchUserDMChannel
  } = useChannelsStore()
  const { usersMap, usersMapInitialFetchPromise, fetchUserByName } =
    useUsersStore()
  const { fetchClipFolder } = useClipFoldersStore()
  const messageQuery = useMessageQuery()
  const fileQuery = useFileQuery()

  /**
   * 現在のルートで表示対象となる `?file=` の値。
   * リダイレクト先が表示を所有するルート (Index / Message / File) や
   * MainPage 以外のルート (Settings 等) では `undefined` になり、
   * `/files/A?file=B` で B が先に開いたり、keep-alive で残った
   * MainPage の監視で設定画面の上にモーダルが開いたりしない。
   * ルート名とクエリを1つのcomputedにまとめることで、
   * 両方が同時に変わっても同期は1回だけ発火する。
   */
  const activeFileQuery = computed(() =>
    isFileModalRoute(route.name) ? fileQuery.value : undefined
  )

  /** 存在確認が済んだファイルID (画面遷移側の同期可否判定に使う) */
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

  /**
   * 画面遷移処理の世代カウンタ。`onScreenRouteChange` が走るたびに進み、
   * 各ハンドラは `await` 後に自分の世代が最新かを確認する。
   * `?file=` の存在確認 (`onFileQueryChange`) が先に終わって
   * `/files/:id` へ置き換えた場合など、後から完了した古いハンドラが
   * NotFound画面を上書きしないようにするため。
   */
  let screenRouteGeneration = 0

  // リダイレクトを行うハンドラは `true` を返し、呼び出し側は
  // 初回表示判定などをリダイレクト先の処理に任せて早期returnする。
  // 世代が古くなったハンドラも `true` を返して後続処理を止める
  const onRouteChangedToIndex = async (isStale: () => boolean) => {
    const startupChannelPath = await getStartupChannelPath()
    if (isStale()) return true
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
    await bothChannelsMapInitialFetchPromise
    if (isStale()) return true

    if (channelTree.value.children.length === 0) {
      // まだチャンネルツリーが構築されていない
      return
    }

    const pathOrId = state.channelParam ?? ''

    const id = (() => {
      if (channelsMap.value.has(pathOrId)) {
        return pathOrId
      }

      return setFallbackForNullishOrOnError(null).exec(() =>
        channelPathStringToId(pathOrId)
      )
    })()

    if (!id) {
      const startupChannelPath = await getStartupChannelPath()
      if (isStale()) return true
      await router
        .replace({
          path: constructChannelPath(startupChannelPath),
          query: route.query
        })
        .catch(() => undefined)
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
      const user = await fetchUserByName({
        userName: state.currentRouteParam,
        cacheStrategy: 'useCache'
      })
      if (isStale()) return true
      if (!user) throw new Error('user not found')

      const dmChannelId =
        userIdToDmChannelIdMap.value.get(user.id) ??
        (await fetchUserDMChannel(user.id))
      if (isStale()) return true

      if (!dmChannelId) throw new Error('failed to fetch DM channel ID')

      changePrimaryViewToDM({
        channelId: dmChannelId,
        userName: user.name,
        entryMessageId: messageQuery.value
      })
      state.view = 'main'
    } catch {
      if (isStale()) return true
      state.view = 'not-found'
      return
    }
  }

  const onRouteChangedToClipFolders = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const id = state.idParam!
    const clipFolder = await fetchClipFolder({
      clipFolderId: id,
      cacheStrategy: 'useCache'
    })
    if (isStale()) return true
    if (!clipFolder) {
      state.view = 'not-found'
      return
    }
    changePrimaryViewToClip({ clipFolderId: id })
    state.view = 'main'
  }

  /**
   * `/files/:id` は対象チャンネル (なければ起動時チャンネル) の
   * `?file={UUID}` へリダイレクトする。モーダル自体は
   * `file` クエリの監視側が開く。
   * リダイレクトに成功したら `true` を返す。
   */
  const onRouteChangedToFile = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const fileId = state.idParam!
    // await中にユーザーが別の画面へ移動していたら、
    // このコールバックは古い遷移のものなので何もしない
    // (新しいルートを上書きしたりnot-foundにしたりしない)。
    // `true`を返して呼び出し側の後続処理も止める。
    const isStaleFileRoute = () =>
      isStale() ||
      route.name !== RouteName.File ||
      getFirstParam(route.params['id']) !== fileId

    const file = await fetchFileMetaData({ fileId }).catch(() => undefined)

    if (!file) {
      if (isStaleFileRoute()) {
        return true
      }
      // ファイルがなかった
      state.view = 'not-found'
      return
    }

    // チャンネルIDをチャンネルパスに変換するのに必要
    await bothChannelsMapInitialFetchPromise

    if (isStaleFileRoute()) {
      return true
    }

    if (channelTree.value.children.length === 0) {
      // まだチャンネルツリーが構築されていない
      return
    }

    const channelId = file.channelId ?? (await getStartupChannelId())

    if (dmChannelsMap.value.has(channelId)) {
      // ユーザーIDからユーザー名への変換に必要
      await usersMapInitialFetchPromise
    }

    const link = setFallbackForNullishOrOnError(null).exec(() =>
      channelIdToLink(channelId)
    )
    const path = link ?? constructChannelPath(await getStartupChannelPath())

    // 全てのawaitが終わった直後、replaceの直前に再確認する
    if (isStaleFileRoute()) {
      return true
    }

    await router
      .replace({
        path,
        query: { ...route.query, [fileQueryKey]: fileId },
        hash: route.hash
      })
      .catch(() => undefined)
    // state.viewはリダイレクト先のハンドラに任せる
    // (DMではユーザー取得を待つ間にMainViewがマウントされてしまうため)
    return true
  }

  const onRouteChangedToMessage = async (isStale: () => boolean) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const message = await fetchMessage({ messageId: state.idParam! })
    if (isStale()) return true
    if (!message?.channelId) {
      // チャンネルがなかった
      state.view = 'not-found'
      return
    }

    const channelId = message.channelId

    // チャンネルIDをチャンネルパスに変換するのに必要
    await bothChannelsMapInitialFetchPromise
    if (isStale()) return true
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
      await usersMapInitialFetchPromise
      if (isStale()) return true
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

  /**
   * 画面遷移の監視。`?file=` の着脱ではチャンネル再読み込み等が
   * 走らないよう、クエリは `message` のみに絞る。
   */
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
        redirected = await onRouteChangedToIndex(isStale)
        break
      case RouteName.Channel:
        redirected = await onRouteChangedToChannel(isStale)
        break
      case RouteName.User:
        redirected = await onRouteChangedToUser(isStale)
        break
      case RouteName.ClipFolders:
        redirected = await onRouteChangedToClipFolders(isStale)
        break
      case RouteName.File:
        redirected = await onRouteChangedToFile(isStale)
        break
      case RouteName.Message:
        redirected = await onRouteChangedToMessage(isStale)
        break
      default:
        // MainPage以外のルート (Login等) では初回表示判定を進めない。
        // 未ログインで `?file=` 付きURLを開いて /login へ飛んだ場合も、
        // ログイン後に戻った先で初回表示として扱えるようにする
        return
    }

    if (isStale()) {
      // 後続の画面遷移が始まっているので、初回判定や同期はそちらに任せる
      return
    }

    if (redirected) {
      // 初回判定と isOnInitialModalRoute の更新はリダイレクト先に任せる。
      // リダイレクト先の処理が先に完了している場合に、ここで
      // isOnInitialModalRoute を落とすと直接表示の判定を上書きしてしまう
      return
    }

    if (state.isInitialView) {
      // `?file=` 付きURLを直接開いた場合は、
      // 閉じるときに履歴を戻らずクエリを取り除く
      const isInitialFileModal = !!activeFileQuery.value
      isOnInitialModalRoute.value = isInitialFileModal
      if (!isInitialFileModal) {
        // 初回表示かつモーダルを表示する必要がない状態なので、stateをクリア
        clearModalState()
      }
      state.isInitialView = false
    } else {
      // 画面遷移したら「直接開いたモーダル」ではなくなる
      // (not-foundから戻った場合等にフラグが残らないようにする)
      isOnInitialModalRoute.value = false
    }
    // 最終ルート確定後に同期し直す。無効チャンネル + `?file=` の
    // 初回表示では、先に同期した `history.state.modalState` が
    // リダイレクトの `router.replace` で消える一方、ルート名も
    // `?file=` も変わらないため `activeFileQuery` のwatchは
    // 再発火しない。ここで書き戻すことで履歴との同期を保つ
    // (既に同期済みの場合は `syncFileModal` 側で何もしない)。
    // 存在確認が済んでいないファイルはここでは開かず、
    // `onFileQueryChange` の確認完了後に同期する
    // (存在しないファイルでモーダルが一瞬開くのを防ぐ)
    if (!activeFileQuery.value || activeFileQuery.value === validatedFileId) {
      syncFileModal(activeFileQuery.value)
    }
    closeNav()
  }

  // ログイン確認完了 (`triggerRouteParamChange` 呼び出し) までは
  // 両 `watch` のコールバックを無視する。未ログインで `?file=` 付き
  // URLを開くと MainPage が keep-alive 配下に残ったまま /login へ
  // 遷移し、ログイン後に戻った際 watch と trigger の二重実行で
  // `isOnInitialModalRoute` が上書きされてしまうため
  let isInitialized = false

  /**
   * `?file={UUID}` クエリとファイルモーダルの表示を同期する。
   * 画面遷移とは独立に監視するが、初回同期はログイン確認前に
   * 走らないよう `immediate: true` にはせず、
   * ログイン確認後に呼ばれる `triggerRouteParamChange` で行う
   * (未ログインで開いた場合に401で `?file=` が消え、
   * ログイン後のリダイレクト先から失われるのを防ぐ)。
   */
  const onFileQueryChange = async (fileId: string | undefined) => {
    if (!fileId) {
      syncFileModal(undefined)
      return
    }
    // 存在しないファイルでモーダルの暗転背景が一瞬出て無言で閉じる
    // ことがないよう、メタデータの取得が済んでからモーダルを開く
    const file = await fetchFileMetaData({ fileId }).catch(() => undefined)
    if (activeFileQuery.value !== fileId) {
      // 取得中に別の画面・ファイルへ移動していたら何もしない
      return
    }
    if (!file) {
      // ファイルがなかった場合は `/files/:id` へ置き換えて
      // NotFound画面を表示する。`?file=` を取り除くreplaceだと
      // 同一URLの履歴エントリが重複して残ってしまう
      await router.replace(constructFilesPath(fileId)).catch(() => undefined)
      return
    }
    validatedFileId = fileId
    if (state.isInitialView) {
      isOnInitialModalRoute.value = true
    }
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
      if (!isInitialized) return
      onScreenRouteChange(route, prevRoute)
    }
  )

  watch(activeFileQuery, fileId => {
    if (!isInitialized) return
    onFileQueryChange(fileId)
  })

  const triggerRouteParamChange = () => {
    isInitialized = true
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
