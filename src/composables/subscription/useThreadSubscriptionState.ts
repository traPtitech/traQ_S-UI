import { ThreadSubscribeLevel, UserPermission } from '@traptitech/traq'

import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useMeStore } from '/@/store/domain/me'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useToastStore } from '/@/store/ui/toast'
import type { ThreadChannelId } from '/@/types/entity-ids'

export const threadSubscriptionLevels = [
  ThreadSubscribeLevel.inherit,
  ThreadSubscribeLevel.none,
  ThreadSubscribeLevel.subscribed,
  ThreadSubscribeLevel.notified
] as const

const useThreadSubscriptionState = (
  channelId: MaybeRefOrGetter<ThreadChannelId>
) => {
  const {
    threadSubscriptionLoadState,
    savingThreadSubscriptions,
    getThreadSubscriptionLevel,
    isThreadSubscriptionLoaded,
    saveThreadSubscriptionLevel
  } = useSubscriptionStore()
  const { detail } = useMeStore()
  const { addErrorToast } = useToastStore()

  const level = computed(() => getThreadSubscriptionLevel(toValue(channelId)))
  const loadState = computed(() =>
    isThreadSubscriptionLoaded(toValue(channelId))
      ? 'ready'
      : threadSubscriptionLoadState.value
  )
  const disabled = computed(
    () =>
      loadState.value !== 'ready' ||
      savingThreadSubscriptions.value.has(toValue(channelId)) ||
      !detail.value?.permissions.includes(
        UserPermission.EditChannelSubscription
      )
  )

  const save = async (nextLevel: ThreadSubscribeLevel) => {
    if (disabled.value) return
    try {
      await saveThreadSubscriptionLevel(toValue(channelId), nextLevel)
    } catch {
      addErrorToast('スレッドの通知設定の変更に失敗しました')
    }
  }

  return { level, loadState, disabled, save }
}

export default useThreadSubscriptionState
