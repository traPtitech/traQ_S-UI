<template>
  <ModalFrame title="スレッド名を変更">
    <div ref="content" @keydown.esc.stop="cancel">
      <ThreadNameEditor
        v-if="thread"
        v-model="draftName"
        :current-name="thread.name"
        is-editing
        in-modal
        :is-saving="isSaving"
        :disabled="!canEdit"
        :error-message="errorMessage"
        @save="saveName"
        @cancel="cancel"
      />
      <p v-else role="alert">スレッドを取得できませんでした</p>
      <FormButton
        v-if="confirmation?.failed"
        :class="$style.retry"
        type="secondary"
        label="最新の状態を取得"
        @click="retryConfirmation"
      />
    </div>
  </ModalFrame>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'

import ThreadNameEditor from '/@/components/Main/MainView/ThreadView/ThreadNameEditor.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import useThreadEdit, {
  getThreadNameError,
  threadSaveUnknown
} from '/@/composables/channels/useThreadEdit'
import { useMainViewStore } from '/@/store/ui/mainView'
import { useModalStore } from '/@/store/ui/modal'
import type { ThreadChannelId } from '/@/types/entity-ids'

import ModalFrame from './Common/ModalFrame.vue'

const props = defineProps<{ channelId: ThreadChannelId; entryId: string }>()
const {
  thread,
  isParentArchived,
  canEdit,
  isSaving,
  save,
  confirmation,
  retryConfirmation
} = useThreadEdit(() => props.channelId)
const { currentState, shouldShowModal, popOrCloseModal } = useModalStore()
const { primaryView } = useMainViewStore()
const opener = document.activeElement
const content = useTemplateRef('content')
let isMounted = true
let isClosing = false
const draftName = ref(thread.value?.name ?? '')
const saveError = ref<string | null>(null)
const errorMessage = computed(() =>
  isParentArchived.value
    ? '親チャンネルがアーカイブされているため、変更できません'
    : saveError.value
)

onBeforeUnmount(() => {
  isMounted = false
  const modalContent = content.value
  void nextTick(() => {
    const focused = document.activeElement
    if (
      !currentState.value &&
      primaryView.value.type === 'thread' &&
      primaryView.value.channelId === props.channelId &&
      opener instanceof HTMLElement &&
      opener.isConnected &&
      (focused === document.body || modalContent?.contains(focused))
    ) {
      opener.focus()
    }
  })
})

const close = async () => {
  if (
    !isMounted ||
    isClosing ||
    !shouldShowModal.value ||
    currentState.value?.type !== 'thread-name' ||
    currentState.value.entryId !== props.entryId
  ) {
    return
  }
  isClosing = true
  try {
    await popOrCloseModal()
  } finally {
    isClosing = false
  }
}

const cancel = () => {
  if (!isSaving.value) void close()
}

const saveName = async (name: string) => {
  if (name.length === 0 || !canEdit.value || isSaving.value) return
  if (name === thread.value?.name) {
    cancel()
    return
  }
  saveError.value = null
  try {
    const result = await save({ name })
    if (result === 'saved') void close()
    if (result === 'unknown') saveError.value = threadSaveUnknown
  } catch (error) {
    saveError.value = getThreadNameError(error)
  }
}
</script>

<style lang="scss" module>
.retry {
  margin-block-start: 8px;
}
</style>
