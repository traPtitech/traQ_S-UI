import type { Message } from '@traptitech/traq'

import type { Ref } from 'vue'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

import { useQueryClient } from '@tanstack/vue-query'

import { renderMessage } from '/@/lib/markdown/renderMessage'
import { insertMessageInOrder } from '/@/lib/messagePosition'
import { fileMetaOptions, ogpOptions } from '/@/queries/messageResources'
import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

export type LoadingDirection =
  'former' | 'latter' | 'around' | 'latest' | 'refresh'

type LatestState =
  'initial' | 'initialFailed' | 'reached' | 'hasNewer' | 'refreshFailed'

export interface MessagePage {
  ids: MessageId[]
  hasNewer: boolean
}

export interface FetchLimit {
  fetchLimit: Readonly<Ref<number>>
  waitHeightResolved: Promise<void>
}

const useMessageFetcher = (
  props: { entryMessageId?: MessageId },
  /**
   * 表示チャンネル/クリップフォルダによって一意に定まるもの
   *
   * 非同期処理を行う際は表示しようとしてるものが変化しているかチェックする必要があるため、
   * そのチェックの際に前後で変化していないかという形で利用する
   */
  id: Ref<string>,
  fetchFormerMessages: (isReachedEnd: Ref<boolean>) => Promise<MessageId[]>,
  fetchLatterMessages: (() => Promise<MessagePage | undefined>) | undefined,
  fetchAroundMessages:
    | ((
        entryMessage: Message,
        isReachedEnd: Ref<boolean>
      ) => Promise<MessagePage | undefined>)
    | undefined
) => {
  const { fetchMessage, createMessageOwner, messagesMap } = useMessagesStore()
  const client = useQueryClient()
  const owner = createMessageOwner()
  onScopeDispose(owner.dispose)

  // 旧スクローラーは初回の高さ計測までに埋め込みを準備する。
  const renderMessageContent = async (messageId: MessageId) => {
    owner.add(messageId)
    const message = await fetchMessage({ messageId })
    const rendered = await renderMessage(message)

    await Promise.allSettled([
      ...rendered.fileIds.map(id => client.query(fileMetaOptions(id))),
      ...rendered.externalUrls.map(url => client.query(ogpOptions(url))),
      ...rendered.quoteMessageIds.map(async id => {
        const quote = await fetchMessage({ messageId: id })
        await renderMessage(quote)
      })
    ])
  }

  const messageIds = ref<MessageId[]>([])
  const isReachedEnd = ref(false)
  const latestState = ref<LatestState>('initial')
  const needsInitialPage = computed(
    () =>
      latestState.value === 'initial' || latestState.value === 'initialFailed'
  )
  const isReachedLatest = computed(() => latestState.value === 'reached')
  const pendingRefresh = ref<symbol>()
  const isSynchronized = computed(
    () => isReachedLatest.value && !pendingRefresh.value
  )

  const loadCompletion = shallowRef<Promise<void>>()
  const isLoading = computed(() => loadCompletion.value !== undefined)
  const isInitialLoad = ref(false)
  const lastLoadingDirection = ref<LoadingDirection>('latest')

  // 同じチャンネルを開き直した場合も、以前の取得結果を無効にする。
  let viewRevision = 0
  const resetLoadState = () => {
    viewRevision++
    pendingRefresh.value = undefined
    loadCompletion.value = undefined
  }

  /**
   * 表示範囲の読み込みを直列化し、移動前の取得結果が表示に混ざるのを防ぐ。
   */
  const runMessageLoad = <T>(
    fetch: () => Promise<T>,
    apply: (result: T) => void
  ) => {
    if (isLoading.value) return Promise.resolve(false)

    const revision = viewRevision
    const beforeId = id.value
    const request = Promise.resolve()
      .then(fetch)
      .then(result => {
        if (revision !== viewRevision || id.value !== beforeId) return false

        apply(result)

        return true
      })
      .finally(() => {
        if (revision === viewRevision) {
          loadCompletion.value = undefined
        }
      })

    loadCompletion.value = request.then(
      () => undefined,
      () => undefined
    )

    return request
  }

  const waitForMessageLoad = () => loadCompletion.value

  onScopeDispose(resetLoadState)

  const renderMessageFromIds = async (messageIdsToRender: MessageId[]) => {
    await Promise.all(
      messageIdsToRender.map(messageId => renderMessageContent(messageId))
    )
  }

  const reset = () => {
    resetLoadState()
    messageIds.value = []
    isReachedEnd.value = false
    latestState.value = props.entryMessageId ? 'hasNewer' : 'initial'
    isInitialLoad.value = false
    lastLoadingDirection.value = 'latest'
  }

  const restore = (ids: readonly MessageId[]) => {
    for (const id of ids) owner.add(id)

    messageIds.value = [...ids]
  }

  const onLoadFormerMessagesRequest = async () => {
    if (isReachedEnd.value) {
      return
    }

    await runMessageLoad(
      async () => {
        const newMessageIds = await fetchFormerMessages(isReachedEnd)
        await renderMessageFromIds(newMessageIds)
        return newMessageIds
      },
      newMessageIds => {
        isInitialLoad.value = false
        lastLoadingDirection.value = 'former'
        messageIds.value = [...new Set([...newMessageIds, ...messageIds.value])]
      }
    )
  }

  const onLoadLatestMessagesRequest = async () => {
    await runMessageLoad(
      async () => {
        const newMessageIds = await fetchFormerMessages(isReachedEnd)
        await renderMessageFromIds(newMessageIds)
        return newMessageIds
      },
      newMessageIds => {
        isInitialLoad.value = false
        lastLoadingDirection.value = 'latest'
        messageIds.value = [...new Set([...newMessageIds, ...messageIds.value])]
      }
    )
  }

  const onLoadAroundMessagesRequest = async (messageId: MessageId) => {
    if (
      !fetchAroundMessages ||
      isReachedLatest.value ||
      isReachedEnd.value ||
      isLoading.value
    ) {
      return
    }

    await runMessageLoad(
      async () => {
        const entryMessage = await fetchMessage({ messageId })
        if (!entryMessage) return

        return fetchAroundMessages(entryMessage, isReachedEnd)
      },
      page => {
        if (!page) return

        isInitialLoad.value = false
        lastLoadingDirection.value = 'around'
        messageIds.value = page.ids
        latestState.value = page.hasNewer ? 'hasNewer' : 'reached'
      }
    )
  }

  const insertNewMessage = (
    ids: MessageId[],
    messageId: MessageId,
    order: 'message' | 'clip'
  ) => {
    if (ids.includes(messageId)) return

    const message = messagesMap.value.get(messageId)
    if (!message) return

    if (order === 'message') {
      insertMessageInOrder(ids, messagesMap.value, message)
    } else {
      ids.push(messageId)
    }
  }

  const loadLatterMessages = async (mode: 'scroll' | 'refresh') => {
    if (!fetchLatterMessages) return
    if (mode === 'scroll' && (isReachedLatest.value || isLoading.value)) return

    // 再接続後は履歴の補完を待つ間も新着が届くため、既読判定を先に保留する。
    const request = Symbol()
    pendingRefresh.value = request

    try {
      while (loadCompletion.value) {
        await loadCompletion.value
        if (pendingRefresh.value !== request) return
      }

      if (needsInitialPage.value) return
      if (mode === 'refresh' && latestState.value === 'hasNewer') return

      await runMessageLoad(fetchLatterMessages, page => {
        if (!page) return

        const ids = [...messageIds.value]

        for (const id of page.ids) {
          insertNewMessage(ids, id, 'message')
        }

        isInitialLoad.value = false
        lastLoadingDirection.value = mode === 'refresh' ? 'refresh' : 'latter'
        messageIds.value = ids
        latestState.value = page.hasNewer ? 'hasNewer' : 'reached'
      })
    } catch (error) {
      if (pendingRefresh.value === request && mode === 'refresh') {
        latestState.value = 'refreshFailed'
      }

      throw error
    } finally {
      if (pendingRefresh.value === request) pendingRefresh.value = undefined
    }
  }

  const onLoadLatterMessagesRequest = () => loadLatterMessages('scroll')
  const loadNewMessages = () => loadLatterMessages('refresh')

  const addNewMessage = async (
    messageId: MessageId,
    order: 'message' | 'clip'
  ) => {
    const beforeId = id.value
    await renderMessageContent(messageId)

    // チャンネルの移動などで id が変化していたら追加しない
    // https://github.com/traPtitech/traQ_S-UI/issues/4218
    if (beforeId !== id.value) return

    insertNewMessage(messageIds.value, messageId, order)
  }

  const init = () => {
    if (props.entryMessageId) {
      onLoadAroundMessagesRequest(props.entryMessageId)
    } else {
      latestState.value = 'reached'
      onLoadLatestMessagesRequest()
    }
  }

  return {
    messageIds,
    isReachedEnd,
    latestState,
    needsInitialPage,
    isReachedLatest,
    isSynchronized,
    isLoading,
    isInitialLoad,
    lastLoadingDirection,
    reset,
    restore,
    init,
    runMessageLoad,
    waitForMessageLoad,
    renderMessageFromIds,
    onLoadFormerMessagesRequest,
    onLoadLatterMessagesRequest,
    onLoadAroundMessagesRequest,
    loadNewMessages,
    addNewMessage
  }
}

export default useMessageFetcher
