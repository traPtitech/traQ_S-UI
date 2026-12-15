<template>
  <SidebarContentContainer :class="$style.container" :tooltip="description">
    <h2 :class="$style.heading">
      <button
        type="button"
        :class="$style.control"
        :aria-label="`${title} (${description})`"
        :disabled="disabled"
        :aria-disabled="isSaving || undefined"
        @click="changeNotification"
      >
        <span>{{ title }}</span>
        <span :class="$style.indicator" aria-hidden="true">
          <LoadingSpinner
            v-if="loadState === 'loading'"
            :class="$style.spinner"
            color="ui-secondary"
          />
          <AIcon v-else-if="loadState === 'ready'" :name="notification.icon" />
        </span>
      </button>
    </h2>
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
  if (disabled.value || isSaving.value) return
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
.container {
  position: relative;
}

.heading {
  @include size-body1;
  margin: 0;
  font-weight: bold;
}

.control {
  color: inherit;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: 0;

  font: inherit;
  text-align: start;

  &:disabled .indicator {
    opacity: 0.5;
  }

  &::after {
    position: absolute;
    inset: 0;
    border-radius: 4px;
    content: '';
  }

  @media (hover: hover) {
    &:not(:disabled):hover::after {
      cursor: pointer;
      background: currentColor;
      opacity: 0.08;
    }
  }

  &:focus-visible {
    outline: none;

    &::after {
      outline: 2px solid $theme-accent-focus-default;
      outline-offset: -2px;
    }
  }
}

.indicator {
  display: grid;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  place-items: center;
}

.spinner {
  font-size: 12px;
}
</style>
