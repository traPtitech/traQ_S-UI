import { computed, ref, unref } from 'vue'

import type { AxiosProgressEvent } from 'axios'

import useMessageInputStateStatic from '/@/composables/messageInputState/useMessageInputStateStatic'
import useChannelPath from '/@/composables/useChannelPath'
import apis, { buildFilePathForPost, formatResizeError } from '/@/lib/apis'
import { countLength } from '/@/lib/basic/string'
import { nilUuid } from '/@/lib/basic/uuid'
import { replace as embedInternalLink } from '/@/lib/markdown/internalLinkEmbedder'
import { isEmbeddedLink } from '/@/lib/markdown/markdown'
import { MESSAGE_MAX_LENGTH } from '/@/lib/validate'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'
import type {
  Attachment,
  MessageInputStateKey
} from '/@/store/ui/messageInputStateStore'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId } from '/@/types/entity-ids'

/**
 * @param progress アップロード進行状況 0～1
 */
type ProgressCallback = (progress: number) => void

const uploadAttachments = async (
  attachments: ReadonlyArray<Readonly<Attachment>>,
  channelId: ChannelId,
  onProgress: ProgressCallback
) => {
  const responses = []
  for (const [i, attachment] of attachments.entries()) {
    responses.push(
      await apis.postFile(attachment.file, channelId, {
        /**
         * https://github.com/axios/axios#request-config
         */
        onUploadProgress(e: AxiosProgressEvent) {
          if (e.total === undefined || e.total === 0) return
          onProgress((i + e.loaded / e.total) / attachments.length)
        }
      })
    )
  }
  return responses.map(res => buildFilePathForPost(res.data.id))
}

export const createContent = async (
  embeddedText: string,
  fileUrls: string[]
) => {
  const joinContents = (delimiter: string, contents: string[]) =>
    contents.filter(Boolean).join(delimiter)

  const embeddedUrls = fileUrls.join('\n')
  const trimmedEmbeddedText = embeddedText.trimEnd()

  if (trimmedEmbeddedText === '') {
    return joinContents('\n', [embeddedText, embeddedUrls])
  }

  const trimmedEmbeddedTextLines = trimmedEmbeddedText.split(`\n`)

  if (
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    await isEmbeddedLink(trimmedEmbeddedTextLines.at(-1)!)
  ) {
    return joinContents('\n', [trimmedEmbeddedText, embeddedUrls])
  }

  return joinContents('\n\n', [embeddedText, embeddedUrls])
}

const usePostMessage = (
  channelId: MessageInputStateKey,
  inputStateKey = channelId,
  resolvePostChannelId?: (text: string) => Promise<ChannelId>
) => {
  const { getMessageInputState } = useMessageInputStateStatic()
  const { channelPathStringToId, channelIdToShortPathString } = useChannelPath()
  const { addErrorToast } = useToastStore()
  const { bothChannelsMapInitialFetchPromise, channelsMap } = useChannelsStore()
  const { usersMapInitialFetchPromise, findUserByName } = useUsersStore()
  const { userGroupsMapInitialFetchPromise, getUserGroupByName } =
    useGroupsStore()

  const isForce = computed(() => channelsMap.value.get(unref(channelId))?.force)
  const confirmString = computed(
    () =>
      `${channelIdToShortPathString(
        unref(channelId),
        true
      )}に投稿されたメッセージは全員に通知されます。メッセージを投稿しますか？\n注) このチャンネルは重要な連絡以外には使用しないでください。`
  )

  const isPosting = ref(false)
  const progress = ref(0)

  const postMessage = async () => {
    // awaitによって変化しないようにあえてリアクティブでないものを取得する
    const { state, isEmpty, startPosting, clearState } =
      getMessageInputState(inputStateKey)
    // awaitの前でunrefしておかないと別のチャンネルに投稿されうる
    const cId = unref(channelId)

    if (isPosting.value || (isEmpty && !resolvePostChannelId)) return false

    if (isForce.value && !confirm(confirmString.value)) {
      // 強制通知チャンネルでconfirmをキャンセルしたときは何もしない
      return false
    }

    const finishPosting = startPosting()
    if (!finishPosting) return false

    const { text } = state
    const attachments = [...state.attachments]
    isPosting.value = true
    try {
      if (resolvePostChannelId && isEmpty) {
        await resolvePostChannelId(text)
        clearState()
        return true
      }

      await Promise.all([
        usersMapInitialFetchPromise,
        userGroupsMapInitialFetchPromise,
        bothChannelsMapInitialFetchPromise
      ])

      const embeddedText = embedInternalLink(text, {
        getUser: findUserByName,
        getGroup: getUserGroupByName,
        getChannel: path => {
          try {
            const id = channelPathStringToId(path)
            return { id }
          } catch {
            return undefined
          }
        }
      })

      const dummyFileUrls = attachments.map(() => buildFilePathForPost(nilUuid))
      const dummyText = await createContent(embeddedText, dummyFileUrls)
      if (countLength(dummyText) > MESSAGE_MAX_LENGTH) {
        addErrorToast('メッセージが長すぎます')
        return false
      }

      const postChannelId = resolvePostChannelId
        ? await resolvePostChannelId(text)
        : cId
      const fileUrls = await uploadAttachments(
        attachments,
        postChannelId,
        p => {
          progress.value = p
        }
      )

      await apis.postMessage(postChannelId, {
        content: await createContent(embeddedText, fileUrls)
      })

      clearState()
      return true
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('メッセージ送信に失敗しました', e)

      addErrorToast(formatResizeError(e, 'メッセージ送信に失敗しました'))
      return false
    } finally {
      finishPosting()
      isPosting.value = false
      progress.value = 0
    }
  }
  return { postMessage, isPosting, progress }
}

export default usePostMessage
