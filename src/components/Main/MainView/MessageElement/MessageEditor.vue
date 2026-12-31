<template>
  <div ref="containerEle" :class="$style.container">
    <MessageInputKeyGuide :show="isModifierKeyPressed" is-edit />
    <MessageInputUploadProgress
      v-if="isPostingAttachment"
      :progress="attachmentPostProgress"
    />
    <div :class="$style.inputContainer">
      <MessageInputTextArea
        ref="textareaComponentRef"
        v-model="text"
        :class="$style.inputTextArea"
        :is-posting="isPostingAttachment"
        simple-padding
        is-max-height-none
        @add-attachments="onAddAttachments"
        @modifier-key-down="onModifierKeyDown"
        @modifier-key-up="onModifierKeyUp"
        @post-message="editMessage"
      />
      <!-- divで包まないとホバー時の拡大の中心位置がずれる -->
      <div>
        <MessageInputInsertStampButton
          :class="$style.iconButton"
          :disabled="isPostingAttachment"
          @click="toggleStampPicker"
        />
        <MessageInputUploadButton
          :class="$style.iconButton"
          :disabled="isPostingAttachment"
          @click="addAttachment"
        />
      </div>
    </div>
    <div :class="$style.controls">
      <FormButton label="キャンセル" type="tertiary" @click="cancel" />
      <FormButton
        label="OK"
        :disabled="isPostingAttachment"
        @click="editMessage"
      />
    </div>
  </div>
</template>

<script lang="ts">
import type { Ref } from 'vue'
import { computed, onMounted, ref, shallowRef, toRef } from 'vue'

import type { AxiosProgressEvent } from 'axios'

import useAttachments from '/@/components/Main/MainView/MessageInput/composables/useAttachments'
import useModifierKey from '/@/components/Main/MainView/MessageInput/composables/useModifierKey'
import { useRetainedMessage } from '/@/composables/message/useRetainedMessage'
import apis, { buildFilePathForPost, formatResizeError } from '/@/lib/apis'
import { countLength } from '/@/lib/basic/string'
import { getResizedFile } from '/@/lib/resize'
import { MESSAGE_MAX_LENGTH } from '/@/lib/validate'
import {
  type MessageDraft,
  useMessageEditingStateStore
} from '/@/store/ui/messageEditingStateStore'
import { useToastStore } from '/@/store/ui/toast'

import useTextStampPickerInvoker from '../composables/useTextStampPickerInvoker'

const useEditMessage = (draft: MessageDraft) => {
  const { finishEditing } = useMessageEditingStateStore()
  const { addErrorToast } = useToastStore()
  const editMessage = async () => {
    const content = draft.text
    if (countLength(content) > MESSAGE_MAX_LENGTH) {
      addErrorToast('メッセージが長すぎます')
      return
    }

    try {
      await apis.editMessage(draft.messageId, { content })

      if (draft.text === content) finishEditing(draft)
    } catch {
      addErrorToast('メッセージの編集に失敗しました')
    }
  }
  const cancel = () => {
    finishEditing(draft)
  }
  return { editMessage, cancel }
}

const useAttachmentsEditor = (
  props: { channelId: string },
  text: Ref<string>
) => {
  const { addErrorToast } = useToastStore()

  const isPosting = ref(false)
  const progress = ref(0)

  const postAttachment = async (file: File) => {
    if (isPosting.value) return

    isPosting.value = true

    try {
      const attachmentFile = await getResizedFile(file)

      const { data } = await apis.postFile(attachmentFile, props.channelId, {
        /**
         * https://github.com/axios/axios#request-config
         */
        onUploadProgress(e: AxiosProgressEvent) {
          if (e.total === undefined || e.total === 0) return

          progress.value = e.loaded / e.total
        }
      })

      const fileUrl = buildFilePathForPost(data.id)
      text.value = text.value !== '' ? `${text.value}\n${fileUrl}` : fileUrl
    } catch (err) {
      addErrorToast(
        formatResizeError(err, 'ファイルのアップロードに失敗しました')
      )
    } finally {
      progress.value = 0
      isPosting.value = false
    }
  }

  const { addAttachment } = useAttachments(postAttachment)

  const onAddAttachments = async (files: File[]) => {
    for (const file of files) {
      await postAttachment(file)
    }
  }

  return {
    isPostingAttachment: isPosting,
    attachmentPostProgress: progress,
    onAddAttachments,
    addAttachment
  }
}
</script>

<script lang="ts" setup>
import MessageInputInsertStampButton from '/@/components/Main/MainView/MessageInput/MessageInputInsertStampButton.vue'
import MessageInputKeyGuide from '/@/components/Main/MainView/MessageInput/MessageInputKeyGuide.vue'
import MessageInputTextArea from '/@/components/Main/MainView/MessageInput/MessageInputTextArea.vue'
import MessageInputUploadButton from '/@/components/Main/MainView/MessageInput/MessageInputUploadButton.vue'
import MessageInputUploadProgress from '/@/components/Main/MainView/MessageInput/MessageInputUploadProgress.vue'
import FormButton from '/@/components/UI/FormButton.vue'

const props = defineProps<{
  draft: MessageDraft
  channelId: string
}>()

useRetainedMessage(() => props.draft.messageId)
const text = toRef(props.draft, 'text')

const { editMessage, cancel } = useEditMessage(props.draft)
const { isModifierKeyPressed, onModifierKeyDown, onModifierKeyUp } =
  useModifierKey()

const textareaComponentRef =
  shallowRef<InstanceType<typeof MessageInputTextArea>>()

const textareaRef = computed(() => textareaComponentRef.value?.textareaRef)

const containerEle = ref<HTMLDivElement>()
const { toggleStampPicker } = useTextStampPickerInvoker(
  text,
  textareaRef,
  containerEle
)

const {
  isPostingAttachment,
  attachmentPostProgress,
  addAttachment,
  onAddAttachments
} = useAttachmentsEditor(props, text)

onMounted(() => {
  textareaRef.value?.focus()
})
</script>

<style lang="scss" module>
.container {
  position: relative;
}
.inputContainer {
  @include background-secondary;
  width: 100%;
  display: flex;
  flex-direction: row;
  margin: 8px 0;
  padding: 8px;
  border-radius: 4px;
  justify-content: space-between;

  .container[data-is-mobile] & {
    padding: 4px 0;
  }
}
.inputTextArea {
  margin: 0 4px;
  overflow: hidden;
}
.iconButton {
  margin: 4px 0;
  &:first-child {
    margin-top: 0;
  }
  &:last-child {
    margin-bottom: 0;
  }
}
.controls {
  display: grid;
  grid-template-columns: auto auto;
  column-gap: 16px;
}
</style>
