<template>
  <div :class="$style.container">
    <p v-if="isForceNotification" role="status">強制通知チャンネル</p>
    <div v-else-if="loadFailed">
      <p role="alert">通知状態の取得に失敗しました</p>
      <FormButton type="secondary" label="再試行" compact @click="reload()" />
    </div>
    <template v-if="subscribers">
      <FilterInput v-model="query" />
      <div :class="$style.list">
        <UserNotificationListItem
          v-for="entry in subscriptionStateSorted"
          :key="entry.userId"
          :class="$style.item"
          :user-id="entry.userId"
          :subscribed="entry.subscribed"
          :disabled="
            !canEdit || loading || loadFailed || pendingUsers.has(entry.userId)
          "
          @change-notification="onChangeNotification"
        />
      </div>
    </template>
    <p v-else-if="loading" role="status">通知状態を読み込み中…</p>
  </div>
</template>

<script lang="ts" setup>
import { UserPermission } from '@traptitech/traq'

import { computed, ref, watch } from 'vue'

import FilterInput from '/@/components/UI/FilterInput.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import useChannelSubscribers from '/@/composables/subscription/useChannelSubscribers'
import useUserList from '/@/composables/users/useUserList'
import useTextFilter from '/@/composables/utils/useTextFilter'
import { compareStringInsensitive } from '/@/lib/basic/string'
import { useMeStore } from '/@/store/domain/me'
import { useToastStore } from '/@/store/ui/toast'
import type { ChannelId, UserId } from '/@/types/entity-ids'

import UserNotificationListItem from './UserNotificationListItem.vue'

const props = defineProps<{ channelId: ChannelId }>()
const { myId, detail } = useMeStore()
const { addErrorToast } = useToastStore()
const { subscribers, loading, loadFailed, reload, isForceNotification, save } =
  useChannelSubscribers(props)
const pendingUsers = ref(new Set<UserId>())
const canEdit = computed(() =>
  detail.value?.permissions.includes(UserPermission.EditChannelSubscription)
)

const initialSubscribers = ref<ReadonlySet<UserId>>(new Set())
watch(
  subscribers,
  (newVal, oldVal) => {
    if (oldVal === undefined && newVal) {
      initialSubscribers.value = newVal
    }
  },
  { immediate: true }
)

const allUsersWithoutMe = useUserList(
  computed(() => ['inactive', 'bot', ...(myId.value ? [myId.value] : [])])
)

const { query, filteredItems } = useTextFilter(allUsersWithoutMe, [
  'name',
  'displayName'
])

const subscriptionStateSorted = computed(() =>
  filteredItems.value
    .map(u => ({
      userId: u.id,
      name: u.name,
      subscribed: subscribers.value?.has(u.id) ?? false
    }))
    .sort((u1, u2) => {
      const s1 = initialSubscribers.value.has(u1.userId)
      const s2 = initialSubscribers.value.has(u2.userId)
      return s1 && !s2
        ? -1
        : !s1 && s2
          ? 1
          : compareStringInsensitive(u1.name, u2.name)
    })
)

const onChangeNotification = async (userId: UserId, subscribe: boolean) => {
  if (
    !canEdit.value ||
    loading.value ||
    loadFailed.value ||
    pendingUsers.value.has(userId)
  ) {
    return
  }
  pendingUsers.value.add(userId)
  try {
    await save(userId, subscribe)
  } catch {
    addErrorToast('通知設定の変更に失敗しました')
  } finally {
    pendingUsers.value.delete(userId)
  }
}
</script>

<style lang="scss" module>
.container {
  @include color-ui-secondary;
  margin-top: 4px;
}
.list {
  height: 300px;
  margin-top: 4px;
  padding: 0 4px;
  overflow-y: auto;
}
.item {
  margin: 16px 0;
}
</style>
