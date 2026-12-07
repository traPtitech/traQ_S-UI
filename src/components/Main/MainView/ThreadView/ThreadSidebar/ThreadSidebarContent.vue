<template>
  <div v-if="thread" :class="$style.content">
    <SidebarContentContainer>
      <ThreadNameEditor
        v-model="draftName"
        :current-name="thread.name"
        :is-editing="isEditing"
        :is-saving="isSaving"
        :error-message="nameError"
        :can-edit="hasEditPermission"
        :disabled="!canEdit"
        @edit="startEditing"
        @cancel="cancelEditing"
        @save="saveName"
      />
    </SidebarContentContainer>
    <ChannelInformationSidebarViewers
      v-model="isViewersDetailOpen"
      :viewer-ids="viewerIds"
      :inactive-viewer-ids="inactiveViewerIds"
    />
    <ThreadSidebarParentMessage :message-id="thread.parentMessageId" />
    <ChannelInformationSidebarPinned
      :pinned-message-length="pinnedMessagesCount"
      role="button"
      tabindex="0"
      @click-link="emit('moveToPinned')"
      @keydown.enter.prevent="emit('moveToPinned')"
      @keydown.space.prevent="emit('moveToPinned')"
    />
    <ChannelInformationSidebarEvents
      role="button"
      tabindex="0"
      @click-link="emit('moveToEvents')"
      @keydown.enter.prevent="emit('moveToEvents')"
      @keydown.space.prevent="emit('moveToEvents')"
    />
    <ThreadSidebarUsers
      title="メンバー"
      :user-ids="memberIds"
      :loading="!subscribers && loading"
      :load-failed="!subscribers && loadFailed"
    />
    <ThreadSidebarUsers
      v-if="botIds?.length"
      title="参加BOT"
      :user-ids="botIds"
    />
    <div v-if="hasEditPermission" :class="$style.archive">
      <FormButton
        type="secondary"
        :label="thread.archived ? 'アーカイブ解除' : 'アーカイブ'"
        :loading="savingArchive"
        :disabled="!canEdit || isSaving || isEditing"
        :class="$style.archiveButton"
        @click.prevent="toggleArchive"
      />
      <p v-if="isParentArchived" :class="$style.error">
        親チャンネルがアーカイブされているため、変更できません
      </p>
      <p v-if="archiveError" role="alert" :class="$style.error">
        {{ archiveError }}
      </p>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue'

import ChannelInformationSidebarEvents from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/ChannelInformationSidebarEvents.vue'
import ChannelInformationSidebarPinned from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/ChannelInformationSidebarPinned.vue'
import ChannelInformationSidebarViewers from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/ChannelInformationSidebarViewers.vue'
import useChannelBots from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelInformationSidebar/composables/useChannelBots'
import SidebarContentContainer from '/@/components/Main/MainView/PrimaryViewSidebar/SidebarContentContainer.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import useThreadEdit, {
  getThreadNameError,
  threadArchiveError,
  threadSaveUnknown
} from '/@/composables/channels/useThreadEdit'
import useChannelSubscribers from '/@/composables/subscription/useChannelSubscribers'
import { useUsersStore } from '/@/store/entities/users'
import type { ChannelId, UserId } from '/@/types/entity-ids'

import ThreadNameEditor from '../ThreadNameEditor.vue'
import ThreadSidebarParentMessage from './ThreadSidebarParentMessage.vue'
import ThreadSidebarUsers from './ThreadSidebarUsers.vue'

const props = withDefaults(
  defineProps<{
    channelId: ChannelId
    viewerIds: readonly UserId[]
    inactiveViewerIds: readonly UserId[]
    pinnedMessagesCount?: number
  }>(),
  { pinnedMessagesCount: 0 }
)
const isViewersDetailOpen = defineModel<boolean>('isViewersDetailOpen', {
  required: true
})
const emit = defineEmits<{ moveToPinned: []; moveToEvents: [] }>()
const { activeUsersMap } = useUsersStore()
const { thread, hasEditPermission, isParentArchived, canEdit, isSaving, save } =
  useThreadEdit(() => props.channelId)
const { subscribers, loading, loadFailed } = useChannelSubscribers(props)
const memberIds = computed(() =>
  [...(subscribers.value ?? [])].filter(id => activeUsersMap.value.has(id))
)
const botIds = useChannelBots(props)
const isEditing = ref(false)
const draftName = ref('')
const savingArchive = ref(false)
const nameError = ref<string | null>(null)
const archiveError = ref<string | null>(null)

const startEditing = () => {
  if (!canEdit.value || isSaving.value || !thread.value) return
  draftName.value = thread.value.name
  nameError.value = null
  isEditing.value = true
}
const cancelEditing = () => {
  if (isSaving.value) return
  isEditing.value = false
  nameError.value = null
  draftName.value = thread.value?.name ?? ''
}
const saveName = async (name: string) => {
  if (name.length === 0 || !canEdit.value || isSaving.value) return
  if (name === thread.value?.name) {
    cancelEditing()
    return
  }
  nameError.value = archiveError.value = null
  try {
    const result = await save({ name })
    if (result === 'saved') isEditing.value = false
    if (result === 'unknown') nameError.value = threadSaveUnknown
  } catch (error) {
    nameError.value = getThreadNameError(error)
  }
}
const toggleArchive = async () => {
  if (!thread.value || !canEdit.value || isSaving.value || isEditing.value)
    return
  archiveError.value = nameError.value = null
  savingArchive.value = true
  try {
    const result = await save({ archived: !thread.value.archived })
    if (result === 'unknown') archiveError.value = threadSaveUnknown
  } catch {
    archiveError.value = threadArchiveError
  } finally {
    savingArchive.value = false
  }
}
</script>

<style lang="scss" module>
.content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  // 320pxのサイドバー内でスクロールバーの予約幅による縮小を防ぐ。
  width: 256px;
}
.archive {
  padding: 8px;
}
.archiveButton {
  width: 100%;
}
.error {
  @include size-body2;
  margin-top: 8px;
  color: $theme-accent-error-default;
}
</style>
