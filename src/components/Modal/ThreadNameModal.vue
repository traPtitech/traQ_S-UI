<template>
  <ModalFrame ref="modalFrame" title="スレッド名を変更">
    <div @keydown.esc.stop="cancel">
      <ThreadNameEditor
        v-if="thread"
        v-model="draftName"
        :current-name="thread.name"
        is-editing
        in-modal
        :is-saving="isSaving"
        :disabled="!canEdit"
        :error-message="errorMessage"
        @save="onSaveName"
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
import { computed, onBeforeUnmount, ref } from 'vue'

import ThreadNameEditor from '/@/components/Main/MainView/ThreadView/ThreadNameEditor.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import useThreadEdit from '/@/composables/channels/useThreadEdit'
import useRestoreChannelFocus from '/@/composables/modal/useRestoreChannelFocus'
import { useModalStore } from '/@/store/ui/modal'
import type { ThreadChannelId } from '/@/types/entity-ids'

import ModalFrame from './Common/ModalFrame.vue'

const props = defineProps<{ channelId: ThreadChannelId; entryId: string }>()
const {
  thread,
  isParentArchived,
  canEdit,
  isSaving,
  saveName,
  nameError,
  confirmation,
  retryConfirmation
} = useThreadEdit(() => props.channelId)
const { currentState, shouldShowModal, popOrCloseModal } = useModalStore()
useRestoreChannelFocus(props.channelId, true)
let isMounted = true
let isClosing = false
const draftName = ref(thread.value?.name ?? '')
const errorMessage = computed(() =>
  isParentArchived.value
    ? '親チャンネルがアーカイブされているため、変更できません'
    : nameError.value
)

onBeforeUnmount(() => {
  isMounted = false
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

const onSaveName = async (name: string) => {
  const result = await saveName(name)
  if (result === 'saved' || result === 'unchanged') void close()
}
</script>

<style lang="scss" module>
.retry {
  margin-block-start: 8px;
}
</style>
