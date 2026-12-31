import { type PatchThreadRequest, UserPermission } from '@traptitech/traq'

import { computed, ref, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { isAxiosError } from 'axios'

import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'
import type { ThreadChannelId } from '/@/types/entity-ids'

const getThreadNameError = (error: unknown) =>
  isAxiosError(error) && error.response?.status === 409
    ? 'この名前はすでに使われています'
    : '名前の保存に失敗しました。もう一度お試しください'

export const threadArchiveError =
  'アーカイブ状態の変更に失敗しました。もう一度お試しください'

export const threadSaveUnknown = '変更結果を確認できませんでした'

const useThreadEdit = (threadId: MaybeRefOrGetter<ThreadChannelId>) => {
  const { detail } = useMeStore()
  const { channelsMap } = useChannelsStore()
  const {
    threadsMap,
    savingThreadIds,
    threadConfirmations,
    saveThread,
    confirmThread
  } = useThreadsStore()
  const thread = computed(() => threadsMap.value.get(toValue(threadId)))
  const parent = computed(() =>
    thread.value ? channelsMap.value.get(thread.value.parentId) : undefined
  )
  const hasEditPermission = computed(
    () => detail.value?.permissions.includes(UserPermission.EditThread) ?? false
  )
  const isParentArchived = computed(() => parent.value?.archived ?? false)
  const confirmation = computed(() =>
    threadConfirmations.value.get(toValue(threadId))
  )
  const canEdit = computed(
    () =>
      hasEditPermission.value &&
      !!parent.value &&
      !isParentArchived.value &&
      !confirmation.value
  )
  const isSaving = computed(() => savingThreadIds.value.has(toValue(threadId)))

  const save = async (patch: PatchThreadRequest) => {
    if (!canEdit.value || isSaving.value) return 'skipped'
    return saveThread(toValue(threadId), patch)
  }

  const nameError = ref<string | null>(null)
  const saveName = async (
    name: string,
    onStart?: () => void
  ): Promise<'saved' | 'unchanged' | 'skipped' | 'unknown' | 'failed'> => {
    if (name.length === 0 || !canEdit.value || isSaving.value) return 'skipped'
    if (name === thread.value?.name) return 'unchanged'

    nameError.value = null
    onStart?.()
    try {
      const result = await save({ name })
      if (result === 'unknown') nameError.value = threadSaveUnknown
      return result
    } catch (error) {
      nameError.value = getThreadNameError(error)
      return 'failed'
    }
  }

  return {
    nameError,
    saveName,
    thread,
    hasEditPermission,
    isParentArchived,
    canEdit,
    isSaving,
    confirmation,
    retryConfirmation: () => confirmThread(toValue(threadId)),
    save
  }
}

export default useThreadEdit
