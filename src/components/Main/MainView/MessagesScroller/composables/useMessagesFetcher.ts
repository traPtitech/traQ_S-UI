import type { Message } from '@traptitech/traq'

import type { Ref } from 'vue'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

import { useQueryClient } from '@tanstack/vue-query'

import { renderMessage } from '/@/lib/markdown/renderMessage'
import { insertMessageInOrder } from '/@/lib/messagePosition'
import { fileMetaOptions, ogpOptions } from '/@/queries/messageResources'
import { useMessagesStore } from '/@/store/entities/messages'
import type { MessageId } from '/@/types/entity-ids'

export type LoadingDirection = 'former' | 'latter' | 'around' | 'latest'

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
  fetchLatterMessages:
    ((isReachedLatest: Ref<boolean>) => Promise<MessageId[]>) | undefined,
  fetchAroundMessages:
    | ((
        entryMessage: Message,
        isReachedLatest: Ref<boolean>,
        isReachedEnd: Ref<boolean>
      ) => Promise<MessageId[]>)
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
  const isReachedLatest = ref(false)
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
    isReachedLatest.value = false
    isInitialLoad.value = false
    lastLoadingDirection.value = 'latest'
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

        const newMessageIds = await fetchAroundMessages(
          entryMessage,
          isReachedLatest,
          isReachedEnd
        )
        await renderMessageFromIds(newMessageIds)
        return newMessageIds
      },
      newMessageIds => {
        if (!newMessageIds) return

        isInitialLoad.value = false
        lastLoadingDirection.value = 'around'
        messageIds.value = newMessageIds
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

      if (mode === 'refresh' && !isReachedLatest.value) return

      await runMessageLoad(
        async () => {
          const ids = await fetchLatterMessages(isReachedLatest)
          await renderMessageFromIds(ids)
          return ids
        },
        newMessageIds => {
          const ids = [...messageIds.value]

          for (const id of newMessageIds) {
            insertNewMessage(ids, id, 'message')
          }

          isInitialLoad.value = false
          lastLoadingDirection.value = 'latter'
          messageIds.value = ids
        }
      )
    } catch (error) {
      if (pendingRefresh.value === request) isReachedLatest.value = false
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
      isReachedLatest.value = true
      onLoadLatestMessagesRequest()
    }
  }

  return {
    messageIds,
    isReachedEnd,
    isReachedLatest,
    isSynchronized,
    isLoading,
    isInitialLoad,
    lastLoadingDirection,
    reset,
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
