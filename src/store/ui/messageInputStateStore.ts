import type { Ref } from 'vue'
import { computed, ref, toRef, unref, watch } from 'vue'

import { promisifyRequest } from 'idb-keyval'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue, {
  key
} from '/@/composables/storage/useIndexedDbValue'
import type { AttachmentType } from '/@/lib/basic/file'
import { useChannelsStore } from '/@/store/entities/channels'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

/**
 * 基本的に直接利用しないで`/@/composables/messageInputState`を利用する
 */

/**
 * ChannelIdの代わりに一意となるもの
 *
 * share-target: Web Share Target APIで使う画面で利用
 */
export type VirtualChannelId =
  'share-target' | `thread-draft:${string}:${string}`

export const threadDraftInputKey = (
  parentChannelId: ChannelId,
  parentMessageId: MessageId
): VirtualChannelId => `thread-draft:${parentChannelId}:${parentMessageId}`

const parseThreadDraftInputKey = (id: string) => {
  if (!id.startsWith('thread-draft:')) return
  const [, parentChannelId, parentMessageId] = id.split(':')
  if (parentChannelId && parentMessageId)
    return { parentChannelId, parentMessageId }
}

export interface MessageInputState {
  text: string
  attachments: Attachment[]
}

export interface ThreadDraft extends MessageInputState {
  parentChannelId: ChannelId
  customName?: string
}

export type Attachment = {
  file: File
  type: AttachmentType
  thumbnailDataUrl?: string
}

export type MessageInputStateKey = Ref<ChannelId> | ChannelId | VirtualChannelId

export const createDefaultValue = () => ({ text: '', attachments: [] })

const useMessageInputStateStorePinia = defineStore(
  'ui/messageInputStateStore',
  () => {
    const initialValue = {
      messageInputState: new Map<ChannelId, MessageInputState>(),
      threadDrafts: new Map<MessageId, ThreadDraft>()
    }

    const [state, , restoringPromise] = useIndexedDbValue(
      'store/ui/messageInputStateStore',
      1,
      {
        1: async getStore => {
          const store = getStore()
          const setReq = store.put(initialValue, key)
          await promisifyRequest(setReq)
        }
      },
      initialValue
    )

    const { channelsMap } = useChannelsStore()

    const states = toRef(() => state.messageInputState)
    const inputChannels = computed(() => [...states.value])
    const threadDrafts = toRef(() => state.threadDrafts)
    const hasInputChannel = computed(
      () => states.value.size > 0 || threadDrafts.value.size > 0
    )
    const shareTargetState = ref<MessageInputState>()
    const postingThreadDrafts = ref(new Set<MessageId>())

    watch(
      channelsMap,
      newChannelsMap => {
        inputChannels.value
          .filter(([cid]) => newChannelsMap.get(cid)?.archived)
          .forEach(([cid]) => {
            states.value.delete(cid)
          })
        for (const [id, draft] of threadDrafts.value) {
          if (newChannelsMap.get(draft.parentChannelId)?.archived) {
            threadDrafts.value.delete(id)
          }
        }
      },
      { deep: true }
    )

    const getStore = (cId: MessageInputStateKey) => {
      const cId_ = unref(cId)
      const draft = parseThreadDraftInputKey(cId_)

      if (draft) return threadDrafts.value.get(draft.parentMessageId)

      if (cId_ === 'share-target') return shareTargetState.value
      return states.value.get(cId_)
    }

    const setThreadDraft = (id: MessageId, draft: ThreadDraft) => {
      if (draft.text || draft.attachments.length || draft.customName?.trim()) {
        threadDrafts.value.set(id, draft)
      } else {
        threadDrafts.value.delete(id)
      }
    }

    const setStore = (cId: MessageInputStateKey, v: MessageInputState) => {
      const cId_ = unref(cId)
      const draft = parseThreadDraftInputKey(cId_)

      if (draft) {
        const { parentChannelId, parentMessageId } = draft
        setThreadDraft(parentMessageId, {
          text: v.text,
          attachments: v.attachments,
          parentChannelId,
          customName: threadDrafts.value.get(parentMessageId)?.customName
        })
        return
      }

      if (cId_ === 'share-target') {
        shareTargetState.value =
          v.text || v.attachments.length ? { ...v } : undefined
        return
      }

      // 空のときは削除、空でないときはセット
      if (v && (v.text !== '' || v.attachments.length > 0)) {
        // コピーしないと参照が変わらないから上書きされる
        // toRawしちゃうとreactiveで包めなくなるので、そうはしない
        states.value.set(cId_, { ...v })
      } else {
        states.value.delete(cId_)
      }
    }

    const setThreadDraftName = (
      id: MessageId,
      parentChannelId: ChannelId,
      customName: string
    ) =>
      setThreadDraft(id, {
        ...(threadDrafts.value.get(id) ?? createDefaultValue()),
        parentChannelId,
        customName
      })

    const removeThreadDraft = (id: MessageId) => threadDrafts.value.delete(id)

    const clearStore = (key: MessageInputStateKey) => {
      const draft = parseThreadDraftInputKey(unref(key))

      if (draft) removeThreadDraft(draft.parentMessageId)
      else setStore(key, createDefaultValue())
    }

    const startPosting = (key: MessageInputStateKey) => {
      const draft = parseThreadDraftInputKey(unref(key))
      if (!draft) return () => undefined

      const { parentMessageId } = draft
      if (postingThreadDrafts.value.has(parentMessageId)) return
      postingThreadDrafts.value.add(parentMessageId)

      return () => postingThreadDrafts.value.delete(parentMessageId)
    }

    const moveThreadDraft = (id: MessageId, threadId: ChannelId) => {
      if (postingThreadDrafts.value.has(id)) return
      const draft = threadDrafts.value.get(id)
      if (!draft) return

      if (draft.text || draft.attachments.length) {
        const existing = states.value.get(threadId)

        setStore(threadId, {
          text: [existing?.text, draft.text].filter(Boolean).join('\n\n'),
          attachments: [...(existing?.attachments ?? []), ...draft.attachments]
        })
      }
      removeThreadDraft(id)
    }

    return {
      inputChannels,
      hasInputChannel,
      threadDrafts,
      restoringPromise,
      getStore,
      setStore,
      setThreadDraftName,
      clearStore,
      startPosting,
      moveThreadDraft
    }
  }
)

export const useMessageInputStateStore = convertToRefsStore(
  useMessageInputStateStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useMessageInputStateStorePinia, import.meta.hot)
  )
}
