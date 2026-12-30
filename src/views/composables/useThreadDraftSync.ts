import { onScopeDispose, watchEffect } from 'vue'

import { useMessagesStore } from '/@/store/entities/messages'
import type { ThreadChannelDetail } from '/@/store/entities/threads'
import { useThreadsStore } from '/@/store/entities/threads'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useMessageInputStateStore } from '/@/store/ui/messageInputStateStore'

const reportSyncError = (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('スレッドの下書きの同期に失敗しました', error)
}

const useThreadDraftSync = () => {
  const { threadsMap, fetchThread, trackSavedThreadDrafts } = useThreadsStore()
  const { fetchMessage } = useMessagesStore()
  const { primaryView } = useMainViewStore()
  const { threadDrafts, restoringPromise, moveThreadDraft } =
    useMessageInputStateStore()

  const matchesDraft = ({ parentId, parentMessageId }: ThreadChannelDetail) =>
    threadDrafts.value.get(parentMessageId)?.parentChannelId === parentId

  watchEffect(() => {
    if (threadDrafts.value.size === 0) return

    const view = primaryView.value

    for (const thread of threadsMap.value.values()) {
      if (!matchesDraft(thread)) continue

      // 開いている下書きは、送信状態と画面遷移を扱う作成画面に任せる。
      if (
        view.type === 'thread-draft' &&
        view.parentMessageId === thread.parentMessageId
      ) {
        continue
      }

      moveThreadDraft(thread.parentMessageId, thread.id)
    }
  })

  const syncThreadDrafts = () => {
    void restoringPromise
      .then(async () => {
        await Promise.allSettled(
          [...threadDrafts.value].map(async ([messageId, draft]) => {
            const message = await fetchMessage({ messageId, ignoreCache: true })

            if (
              message.channelId === draft.parentChannelId &&
              message.threadId
            ) {
              await fetchThread(message.threadId, { accept: matchesDraft })
            }
          })
        )
      })
      .catch(reportSyncError)
  }

  onScopeDispose(
    trackSavedThreadDrafts({
      ready: restoringPromise,
      hasDrafts: () => threadDrafts.value.size > 0,
      matchesDraft,
      sync: syncThreadDrafts
    })
  )

  return syncThreadDrafts
}

export default useThreadDraftSync
