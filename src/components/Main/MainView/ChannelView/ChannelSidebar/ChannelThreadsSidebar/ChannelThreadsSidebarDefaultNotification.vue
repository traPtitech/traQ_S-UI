<template>
  <SidebarContentContainer
    :title="title"
    :tooltip="description"
    :clickable="canChange"
    :title-clickable="canChange"
    @toggle="changeNotification"
  >
    <template #header-control>
      <button
        type="button"
        :class="$style.control"
        :aria-label="`${title} (${description})`"
        :disabled="disabled"
        :aria-disabled="isSaving || undefined"
        @click.stop="changeNotification"
      >
        <LoadingSpinner
          v-if="loadState === 'loading'"
          :class="$style.spinner"
          color="ui-secondary"
        />
        <AIcon v-else-if="loadState === 'ready'" :name="notification.icon" />
      </button>
    </template>
  </SidebarContentContainer>
</template>

<script setup lang="ts">
import {
  ThreadSubscriptionDefaultLevel,
  UserPermission
} from '@traptitech/traq'

import { computed, watch } from 'vue'

import SidebarContentContainer from '/@/components/Main/MainView/PrimaryViewSidebar/SidebarContentContainer.vue'
import AIcon from '/@/components/UI/AIcon.vue'
import LoadingSpinner from '/@/components/UI/LoadingSpinner.vue'
import { useMeStore } from '/@/store/domain/me'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId } from '/@/types/entity-ids'

const props = defineProps<{ channelId: ChannelId }>()
const title = 'デフォルトの通知設定'
const loadError = 'デフォルトの通知設定を取得できませんでした'
const options = {
  [ThreadSubscriptionDefaultLevel.inherit]: {
    icon: 'notified-or-subscribed',
    description: 'チャンネルの通知設定を引き継ぐ',
    next: ThreadSubscriptionDefaultLevel.none
  },
  [ThreadSubscriptionDefaultLevel.none]: {
    icon: 'not-subscribed',
    description: 'なし',
    next: ThreadSubscriptionDefaultLevel.subscribed
  },
  [ThreadSubscriptionDefaultLevel.subscribed]: {
    icon: 'subscribed',
    description: '未読管理',
    next: ThreadSubscriptionDefaultLevel.notified
  },
  [ThreadSubscriptionDefaultLevel.notified]: {
    icon: 'notified',
    description: '通知あり',
    next: ThreadSubscriptionDefaultLevel.inherit
  }
} as const

const { detail } = useMeStore()
const { addErrorToast } = useToastStore()
const {
  threadSubscriptionDefaultLoadState: loadState,
  savingThreadSubscriptionDefaults,
  fetchThreadSubscriptionDefaults,
  getThreadSubscriptionDefaultLevel,
  saveThreadSubscriptionDefaultLevel
} = useSubscriptionStore()
const notification = computed(
  () => options[getThreadSubscriptionDefaultLevel(props.channelId)]
)
const description = computed(() => {
  if (loadState.value === 'loading') return '読み込み中…'
  if (loadState.value === 'error') return loadError
  return notification.value.description
})

const disabled = computed(
  () =>
    loadState.value !== 'ready' ||
    !detail.value?.permissions.includes(UserPermission.EditChannelSubscription)
)
const isSaving = computed(() =>
  savingThreadSubscriptionDefaults.value.has(props.channelId)
)
const canChange = computed(() => !disabled.value && !isSaving.value)

watch(loadState, state => {
  if (state === 'error') addErrorToast(loadError)
})
watch(
  () => props.channelId,
  () => {
    if (loadState.value === 'error') void fetchThreadSubscriptionDefaults()
  },
  { immediate: true }
)

const changeNotification = async () => {
  if (!canChange.value) return
  try {
    await saveThreadSubscriptionDefaultLevel(
      props.channelId,
      notification.value.next
    )
  } catch {
    addErrorToast('デフォルトの通知設定を保存できませんでした')
  }
}
</script>

<style lang="scss" module>
.control {
  display: grid;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: inherit;

  &:disabled {
    opacity: 0.5;
  }

  &:focus-visible {
    border-radius: 4px;
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: 2px;
  }
}

.spinner {
  font-size: 12px;
}
</style>
