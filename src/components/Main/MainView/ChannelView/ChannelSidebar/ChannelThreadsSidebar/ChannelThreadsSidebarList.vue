<template>
  <div :class="$style.container">
    <div :class="$style.filterRow">
      <FilterInput
        v-model="query"
        :class="$style.filter"
        on-secondary
        placeholder="タイトルを検索"
        title="スレッドのタイトルを検索"
      />
      <IconToggleButton
        v-model="showArchivedOnly"
        :class="$style.archiveToggle"
        icon-name="archive"
        icon-mdi
        title="アーカイブ済みのスレッドのみ表示"
      />
    </div>
    <EmptyState v-if="threadListState.failed" role="alert">
      <div>
        {{
          threadListState.threads
            ? 'スレッド一覧を更新できませんでした'
            : 'スレッド一覧を取得できませんでした'
        }}
        <button type="button" :class="$style.retry" @click="emit('retry')">
          再試行
        </button>
      </div>
    </EmptyState>
    <EmptyState v-else-if="!threadListState.threads" role="status">
      読み込み中…
    </EmptyState>
    <div v-if="threadListState.threads" :aria-busy="threadListState.loading">
      <h3 :class="$style.heading">
        {{ showArchivedOnly ? 'アーカイブ済み' : 'アクティブ' }}
        ({{ filteredThreads.length }})
      </h3>
      <div v-if="filteredThreads.length" :class="$style.cards">
        <ChannelThreadsSidebarCard
          v-for="thread in filteredThreads"
          :key="thread.id"
          :to="constructChannelPath(`${channelPath}/${thread.id}`)"
          :title="thread.name"
          :archived="thread.archived"
          :creator-name="
            thread.creatorId ? usersMap.get(thread.creatorId)?.name : undefined
          "
          :unread="
            thread.archived ? undefined : unreadChannelsMap.get(thread.id)
          "
          :parent-message-id="thread.parentMessageId"
        />
      </div>
      <EmptyState v-else>
        {{
          query.trim()
            ? '一致するスレッドがありません'
            : showArchivedOnly
              ? 'アーカイブ済みのスレッドがありません'
              : 'アクティブなスレッドがありません'
        }}
      </EmptyState>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import EmptyState from '/@/components/UI/EmptyState.vue'
import FilterInput from '/@/components/UI/FilterInput.vue'
import IconToggleButton from '/@/components/UI/IconToggleButton.vue'
import useChannelPath from '/@/composables/useChannelPath'
import { constructChannelPath } from '/@/router'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import type { ThreadListState } from '/@/store/domain/threadList'
import { useUsersStore } from '/@/store/entities/users'
import type { ChannelId } from '/@/types/entity-ids'

import ChannelThreadsSidebarCard from './ChannelThreadsSidebarCard.vue'

const props = defineProps<{
  channelId: ChannelId
  threadListState: ThreadListState
}>()
const emit = defineEmits<{
  retry: []
}>()

const { usersMap } = useUsersStore()
const { unreadChannelsMap } = useSubscriptionStore()
const { channelIdToPathString } = useChannelPath()
const channelPath = computed(
  () => channelIdToPathString(props.channelId) ?? props.channelId
)

const query = ref('')
const showArchivedOnly = ref(false)
const filteredThreads = computed(() => {
  const normalizedQuery = query.value.trim().toLowerCase()

  return (props.threadListState.threads ?? []).filter(
    thread =>
      thread.archived === showArchivedOnly.value &&
      thread.name.toLowerCase().includes(normalizedQuery)
  )
})

watch(
  () => props.channelId,
  () => {
    query.value = ''
    showArchivedOnly.value = false
  }
)
</script>

<style lang="scss" module>
.container,
.cards {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.container {
  gap: 24px;
}

.cards {
  gap: 16px;
}

.filterRow {
  display: flex;
  align-items: center;
  gap: 16px;
}

.filter {
  flex: 1;
  min-width: 0;
}

.archiveToggle {
  display: flex;
  flex-shrink: 0;
}

.heading {
  @include color-ui-secondary;
  @include size-body2;
  margin: 0 0 8px;
  font-weight: bold;
}

.retry {
  @include color-accent-primary;
  display: block;
  margin: 8px auto 0;
  cursor: pointer;
}
</style>
