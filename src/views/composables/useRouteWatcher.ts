import {
  computed,
  getCurrentInstance,
  onDeactivated,
  onScopeDispose,
  reactive,
  watch
} from 'vue'
import { useRoute } from 'vue-router'

import { useQueryClient } from '@tanstack/vue-query'

import { useRenderKey } from '/@/composables/dom/useRenderKey'
import useNavigationController from '/@/composables/mainView/useNavigationController'
import useChannelPath from '/@/composables/useChannelPath'
import { useFileQuery } from '/@/composables/utils/useFileQuery'
import { useMessageQuery } from '/@/composables/utils/useMessageQuery'
import { waitWithAbort } from '/@/lib/basic/async'
import { setFallbackForNullishOrOnError } from '/@/lib/basic/fallback'
import { getFirstQuery } from '/@/lib/basic/url'
import { getFirstParam } from '/@/lib/basic/url'
import { isUUID } from '/@/lib/basic/uuid'
import { fileMetaOptions } from '/@/queries/messageResources'
import router, {
  RouteName,
  constructChannelPath,
  constructFilesPath,
  constructMessageQuery,
  constructThreadLocationFromDraft,
  fileQueryKey,
  isFileModalRoute
} from '/@/router'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useChannelTree } from '/@/store/domain/channelTree'
import { useChannelsStore } from '/@/store/entities/channels'
import { useClipFoldersStore } from '/@/store/entities/clipFolders'
import { useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'
import { useUsersStore } from '/@/store/entities/users'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useMessageInputStateStore } from '/@/store/ui/messageInputStateStore'
import { useModalStore } from '/@/store/ui/modal'

type Views = 'none' | 'main' | 'not-found'

const useRouteWatcher = () => {
  const route = useRoute()
  const { fetchThread } = useThreadsStore()
  const {
    primaryView,
    changePrimaryViewToChannel,
    changePrimaryViewToThread,
    changePrimaryViewToDM,
    changePrimaryViewToClip
  } = useMainViewStore()
  const queryClient = useQueryClient()
  const { fetchMessage } = useMessagesStore()
  const { restoringPromise, moveThreadDraft } = useMessageInputStateStore()
  const { channelPathStringToId, channelIdToLink, channelIdToPathString } =
    useChannelPath()
  const { closeNav } = useNavigationController()
  const { syncFileModal, clearModalState } = useModalStore()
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
  const parentMessageQuery = computed(() =>
    getFirstQuery(route.query['parent-message'])
  )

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
    query: computed(() => route.query),
    view: 'none' as Views,
    isInitialView: true
  })

  const snapshotRoute = () => ({
    name: route.name,
    idParam: getFirstParam(route.params['id']),
    channelParam: getFirstParam(route.params['channel']),
    currentRouteParam: state.currentRouteParam,
    parentMessageId: parentMessageQuery.value,
    entryMessageId: messageQuery.value
  })
  type RouteContext = {
    snapshot: ReturnType<typeof snapshotRoute>
    signal: AbortSignal
    wait: <T>(promise: T | Promise<T>) => Promise<T>
  }

  const onRouteChangedToIndex = async (context: RouteContext) => {
    const startupPath = await context.wait(getStartupChannelPath())
    context.signal.throwIfAborted()
    await context.wait(
      router.replace({
        path: constructChannelPath(startupPath),
        query: route.query
      })
    )
    context.signal.throwIfAborted()
  }

  let resolvedThreadLink: string | undefined
  const onRouteChangedToChannel = async (context: RouteContext) => {
    // チャンネルIDをチャンネルパスに変換するのに必要
    await context.wait(bothChannelsMapInitialFetchPromise)
    context.signal.throwIfAborted()

    if (channelTree.value.children.length === 0) {
      // まだチャンネルツリーが構築されていない
      return
    }

    const pathOrId = context.snapshot.channelParam ?? ''
    const reuseThread = resolvedThreadLink === constructChannelPath(pathOrId)
    resolvedThreadLink = undefined

    const id = (() => {
      if (channelsMap.value.has(pathOrId)) {
        return pathOrId
      }

      return setFallbackForNullishOrOnError(null).exec(() =>
        channelPathStringToId(pathOrId)
      )
    })()

    if (!id) {
      const threadId = pathOrId.split('/').at(-1) ?? ''
      if (isUUID(threadId)) {
        const entryMessageId = context.snapshot.entryMessageId
        let channel
        try {
          channel = await context.wait(
            fetchThread(threadId, { force: !reuseThread })
          )
          context.signal.throwIfAborted()
        } catch {
          context.signal.throwIfAborted()
          state.view = 'not-found'
          return
        }

        // SDKにスレッドの型が追加されるまでは応答のフィールドを確認する
        if (
          channel &&
          'parentMessageId' in channel &&
          typeof channel.parentMessageId === 'string' &&
          channel.parentMessageId
        ) {
          changePrimaryViewToThread({
            channelId: channel.id,
            entryMessageId
          })
          state.view = 'main'

          const parentId = channel.parentId
          const parentPath = parentId ? channelIdToPathString(parentId) : null
          if (parentPath) {
            const threadPath = `${parentPath}/${channel.id}`
            if (pathOrId !== threadPath) {
              resolvedThreadLink = constructChannelPath(threadPath)
              await context.wait(
                router.replace({
                  path: resolvedThreadLink,
                  query: route.query,
                  hash: route.hash
                })
              )
              context.signal.throwIfAborted()
              return true
            }
          }
          return
        }
      }
      await onRouteChangedToIndex(context)
      return true
    }

    if (channelsMap.value.has(pathOrId)) {
      await context.wait(
        router.replace({
          path: channelIdToLink(id) as string,
          query: route.query,
          hash: route.hash
        })
      )
      context.signal.throwIfAborted()
      return true
    }

    const { parentMessageId } = context.snapshot
    if (parentMessageId && isUUID(parentMessageId)) {
      const view = primaryView.value
      if (
        !channelsMap.value.get(id)?.archived &&
        view.type === 'thread-draft' &&
        view.channelId === id &&
        view.parentMessageId === parentMessageId
      ) {
        state.view = 'main'
        return
      }
      const parentMessage = await context.wait(
        fetchMessage({ messageId: parentMessageId, ignoreCache: true })
      )
      context.signal.throwIfAborted()
      if (parentMessage.channelId !== id) {
        state.view = 'not-found'
        return
      }
      await context.wait(restoringPromise)
      context.signal.throwIfAborted()

      if (parentMessage.threadId) {
        moveThreadDraft(parentMessageId, parentMessage.threadId)
        const parentPath = channelIdToPathString(id)
        await context.wait(
          router.replace(
            constructThreadLocationFromDraft(
              route,
              parentPath,
              parentMessage.threadId
            )
          )
        )
        return true
      }

      if (!channelsMap.value.get(id)?.archived) {
        primaryView.value = {
          type: 'thread-draft',
          channelId: id,
          parentMessageId
        }
        state.view = 'main'
        return
      }
    }

    changePrimaryViewToChannel({
      channelId: id,
      entryMessageId: context.snapshot.entryMessageId
    })
    state.view = 'main'
  }

  const onRouteChangedToUser = async (context: RouteContext) => {
    try {
      const user = await context.wait(
        fetchUserByName({
          userName: context.snapshot.currentRouteParam,
          cacheStrategy: 'useCache'
        })
      )
      context.signal.throwIfAborted()
      if (!user) throw new Error('user not found')

      const dmChannelId =
        userIdToDmChannelIdMap.value.get(user.id) ??
        (await context.wait(fetchUserDMChannel(user.id)))
      context.signal.throwIfAborted()

      if (!dmChannelId) throw new Error('failed to fetch DM channel ID')

      changePrimaryViewToDM({
        channelId: dmChannelId,
        userName: user.name,
        entryMessageId: context.snapshot.entryMessageId
      })
      state.view = 'main'
    } catch {
      context.signal.throwIfAborted()
      state.view = 'not-found'
      return
    }
  }

  const onRouteChangedToClipFolders = async (context: RouteContext) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const id = context.snapshot.idParam!
    const clipFolder = await context.wait(
      fetchClipFolder({
        clipFolderId: id,
        cacheStrategy: 'useCache'
      })
    )
    context.signal.throwIfAborted()
    if (!clipFolder) {
      state.view = 'not-found'
      return
    }
    changePrimaryViewToClip({ clipFolderId: id })
    state.view = 'main'
  }

  const onRouteChangedToFile = async (context: RouteContext) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const fileId = context.snapshot.idParam!
    const file = await context.wait(
      queryClient.query(fileMetaOptions(fileId)).catch(() => undefined)
    )
    context.signal.throwIfAborted()

    if (!file) {
      // ファイルがなかった
      state.view = 'not-found'
      return
    }

    // チャンネルIDをチャンネルパスに変換するのに必要
    await context.wait(bothChannelsMapInitialFetchPromise)
    context.signal.throwIfAborted()

    if (channelTree.value.children.length === 0) {
      // まだチャンネルツリーが構築されていない
      return
    }

    const channelId =
      file.channelId ?? (await context.wait(getStartupChannelId()))
    context.signal.throwIfAborted()

    let fetchedThread = false

    if (dmChannelsMap.value.has(channelId)) {
      await context.wait(usersMapInitialFetchPromise)
    } else if (!channelsMap.value.has(channelId)) {
      const thread = await context.wait(
        fetchThread(channelId, { force: true }).catch(() => undefined)
      )
      fetchedThread = !!thread
    }
    context.signal.throwIfAborted()

    const link = setFallbackForNullishOrOnError(null).exec(() =>
      channelIdToLink(channelId)
    )
    const path =
      link ?? constructChannelPath(await context.wait(getStartupChannelPath()))
    context.signal.throwIfAborted()

    if (link && fetchedThread) resolvedThreadLink = link

    await router.replace({
      path,
      query: { ...route.query, [fileQueryKey]: fileId },
      hash: route.hash
    })
  }

  const onRouteChangedToMessage = async (context: RouteContext) => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const messageId = context.snapshot.idParam!
    const message = await context.wait(fetchMessage({ messageId }))
    context.signal.throwIfAborted()
    if (!message?.channelId) {
      // チャンネルがなかった
      state.view = 'not-found'
      return
    }

    const channelId = message.channelId

    // チャンネルIDをチャンネルパスに変換するのに必要
    await context.wait(bothChannelsMapInitialFetchPromise)
    context.signal.throwIfAborted()
    if (channelTree.value.children.length === 0) {
      return
    }

    if (!dmChannelsMap.value.has(channelId)) {
      if (!channelsMap.value.has(channelId)) {
        try {
          await context.wait(fetchThread(channelId, { force: true }))
          context.signal.throwIfAborted()
        } catch {
          context.signal.throwIfAborted()
          state.view = 'not-found'
          return
        }
      }
      const link = channelIdToLink(channelId)
      if (!link) {
        state.view = 'not-found'
        return
      }
      if (!channelsMap.value.has(channelId)) {
        resolvedThreadLink = link
      }
      // paramsでchannelPathを指定すると/がエンコードされてバグる
      // https://github.com/traPtitech/traQ_S-UI/issues/1611
      router.replace({
        path: link,
        query: constructMessageQuery(route.query, message.id)
      })
    } else if (dmChannelsMap.value.has(channelId)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const dmChannel = dmChannelsMap.value.get(channelId)!
      // ユーザーIDからユーザー名への変換に必要
      await context.wait(usersMapInitialFetchPromise)
      context.signal.throwIfAborted()
      const user = usersMap.value.get(dmChannel.userId)
      router.replace({
        name: RouteName.User,
        params: { user: user?.name ?? '' },
        query: constructMessageQuery(route.query, message.id)
      })
    } else {
      // チャンネルがなかった
      state.view = 'not-found'
      return
    }

    useRenderKey('messages').refresh()
  }

  let controller: AbortController | undefined
  const cancelRoute = () => controller?.abort()
  onScopeDispose(cancelRoute)
  if (getCurrentInstance()) onDeactivated(cancelRoute)

  const runRoute = async () => {
    cancelRoute()
    const current = new AbortController()
    controller = current
    const context: RouteContext = {
      snapshot: snapshotRoute(),
      signal: current.signal,
      wait: promise => waitWithAbort(Promise.resolve(promise), current.signal)
    }
    const routeName = context.snapshot.name

    try {
      switch (routeName) {
        case RouteName.Index:
          await onRouteChangedToIndex(context)
          return
        case RouteName.Channel:
          if (await onRouteChangedToChannel(context)) return
          break
        case RouteName.User:
          await onRouteChangedToUser(context)
          break
        case RouteName.ClipFolders:
          await onRouteChangedToClipFolders(context)
          break
        case RouteName.File:
          await onRouteChangedToFile(context)
          return
        case RouteName.Message:
          await onRouteChangedToMessage(context)
          return
        default:
          return
      }
      current.signal.throwIfAborted()

      if (state.isInitialView) {
        if (!activeFileQuery.value) {
          clearModalState()
        }

        state.isInitialView = false
      }

      // リダイレクトの replace で `modalState` が消えても watch は
      // 再発火しないため、ここで同期し直す。存在確認が済んでいない
      // ファイルは `onFileQueryChange` の確認完了後に同期する
      if (!activeFileQuery.value || activeFileQuery.value === validatedFileId) {
        syncFileModal(activeFileQuery.value)
      }

      closeNav()
    } catch {
      if (current.signal.aborted) return
      state.view = 'not-found'
    }
  }

  // ログイン確認までは watch を無視する (未ログインで開いた場合に
  // keep-alive 配下の MainPage と二重に同期が走るのを防ぐ)。
  // 初回同期も `immediate: true` にはせず trigger 側で行う
  // (401 で `?file=` が消えるのを防ぐ)
  let isInitialized = false

  const onFileQueryChange = async (fileId: string | undefined) => {
    if (!fileId) {
      syncFileModal(undefined)
      return
    }

    // 存在しないファイルでモーダルが一瞬開かないよう、取得後に開く
    const file = await queryClient
      .query(fileMetaOptions(fileId))
      .catch(() => undefined)
    if (activeFileQuery.value !== fileId) {
      return
    }

    if (!file) {
      // 現在のエントリは既に `?file=` 付きのため、push せず replace で
      // NotFound 画面へ置き換える
      await router.replace(constructFilesPath(fileId)).catch(() => undefined)
      return
    }

    validatedFileId = fileId
    syncFileModal(fileId)
  }

  watch(
    [
      () => state.currentRouteName,
      () => state.currentRouteParam,
      messageQuery,
      parentMessageQuery
    ],
    () => {
      if (isInitialized) void runRoute()
    },
    { flush: 'sync' }
  )

  watch(activeFileQuery, fileId => {
    if (!isInitialized) return

    onFileQueryChange(fileId)
  })

  const triggerRouteParamChange = () => {
    isInitialized = true

    onFileQueryChange(activeFileQuery.value)
    void runRoute()
  }

  return { routeWatcherState: state, triggerRouteParamChange }
}

export default useRouteWatcher
