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
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'
import type {
  Attachment,
  MessageInputStateKey
} from '/@/store/ui/messageInputStateStore'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId } from '/@/types/entity-ids'

/** アップロードの進捗を 0〜1 の割合で通知 */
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
        // https://github.com/axios/axios#request-config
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

/**
 * 入力中の本文と添付ファイルを指定のチャンネルに投稿
 *
 * 初期データの取得中は意図しない遅延送信を防ぐため下書きを残して再送を案内
 *
 * @param inputStateKey 共有画面などで投稿先と下書きの保存先を分けるためのキー
 */
const usePostMessage = (
  channelId: MessageInputStateKey,
  inputStateKey = channelId
) => {
  const { getMessageInputState } = useMessageInputStateStatic()
  const { channelPathStringToId, channelIdToShortPathString } = useChannelPath()
  const { addErrorToast } = useToastStore()
  const { channelsAvailable, channelsMap } = useChannelsStore()
  const { stampsAvailable } = useStampsStore()
  const { usersAvailable, findUserByName } = useUsersStore()
  const { userGroupsAvailable, getUserGroupByName } = useGroupsStore()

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
    // 送信中にチャンネルが切り替わっても投稿先と下書きの対応を維持
    const { state, isEmpty, clearState } = getMessageInputState(inputStateKey)
    const cId = unref(channelId)

    if (isPosting.value || isEmpty) return false

    if (
      !usersAvailable.value ||
      !userGroupsAvailable.value ||
      !channelsAvailable.value ||
      (!stampsAvailable.value && state.text.trimEnd() !== '')
    ) {
      addErrorToast('初期データの取得後にもう一度送信してください')
      return false
    }

    if (isForce.value && !confirm(confirmString.value)) return false

    isPosting.value = true
    try {
      const embeddedText = embedInternalLink(state.text, {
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

      const dummyFileUrls = state.attachments.map(() =>
        buildFilePathForPost(nilUuid)
      )
      const dummyText = await createContent(embeddedText, dummyFileUrls)
      if (countLength(dummyText) > MESSAGE_MAX_LENGTH) {
        addErrorToast('メッセージが長すぎます')
        return false
      }

      const fileUrls = await uploadAttachments(state.attachments, cId, p => {
        progress.value = p
      })

      await apis.postMessage(cId, {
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
      isPosting.value = false
      progress.value = 0
    }
  }
  return { postMessage, isPosting, progress }
}

export default usePostMessage
