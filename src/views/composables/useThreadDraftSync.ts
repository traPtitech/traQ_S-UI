import { shallowReactive, watchEffect } from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import { wsListener } from '/@/lib/websocket'
import type { ThreadCreatedEvent } from '/@/lib/websocket/events'
import { useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useMessageInputStateStore } from '/@/store/ui/messageInputStateStore'
import type { MessageId } from '/@/types/entity-ids'

const reportSyncError = (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('スレッドの下書きの同期に失敗しました', error)
}

const useThreadDraftSync = () => {
  const { fetchMessage } = useMessagesStore()
  const { threadsMap } = useThreadsStore()
  const { primaryView } = useMainViewStore()
  const { threadDrafts, restoringPromise, moveThreadDraft } =
    useMessageInputStateStore()
  const pending = shallowReactive(new Map<MessageId, ThreadCreatedEvent>())

  const matchDraft = (thread: ThreadCreatedEvent) => {
    const { parentMessageId, parentChannelId } = thread

    if (
      threadDrafts.value.get(parentMessageId)?.parentChannelId ===
      parentChannelId
    ) {
      pending.set(parentMessageId, thread)
    }
  }

  watchEffect(() => {
    const view = primaryView.value
    if (view.type !== 'thread') return

    // 親メッセージが削除されていても、開いたスレッドの詳細から下書きを復旧できる。
    const thread = threadsMap.value.get(view.channelId)
    if (!thread) return

    matchDraft({
      id: thread.id,
      parentChannelId: thread.parentId,
      parentMessageId: thread.parentMessageId
    })
  })

  watchEffect(() => {
    const view = primaryView.value

    for (const [id, thread] of pending) {
      // 開いている下書きの移動と画面遷移は作成画面に任せる。
      if (view.type === 'thread-draft' && view.parentMessageId === id) continue

      // 送信中は下書きが残るので、送信完了後に再判定する。
      moveThreadDraft(id, thread.id)
      if (!threadDrafts.value.has(id)) pending.delete(id)
    }
  })

  const syncThreadDrafts = () => {
    void restoringPromise
      .then(async () => {
        await Promise.allSettled(
          [...threadDrafts.value.keys()].map(async messageId => {
            const message = await fetchMessage({ messageId, ignoreCache: true })

            if (message.threadId) {
              matchDraft({
                id: message.threadId,
                parentChannelId: message.channelId,
                parentMessageId: messageId
              })
            }
          })
        )
      })
      .catch(reportSyncError)
  }

  useMittListener(wsListener, 'THREAD_CREATED', thread => {
    void restoringPromise.then(() => matchDraft(thread)).catch(reportSyncError)
  })

  useMittListener(wsListener, 'reconnect', syncThreadDrafts)

  return syncThreadDrafts
}

export default useThreadDraftSync
