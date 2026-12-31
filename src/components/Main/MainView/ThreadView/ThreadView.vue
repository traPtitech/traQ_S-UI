<template>
  <PrimaryViewFrame :is-ready="isReady">
    <template #header>
      <ThreadHeader :channel-id="channelId" />
    </template>
    <template #default>
      <EmptyState v-if="!thread">スレッドを取得できませんでした</EmptyState>
      <div v-else :class="$style.content">
        <div v-if="confirmation?.failed" :class="$style.confirmation">
          <p role="alert">
            {{
              confirmation.outcome === 'saved'
                ? '保存しましたが、最新の状態を取得できませんでした'
                : '変更結果を確認できませんでした'
            }}
          </p>
          <FormButton
            type="secondary"
            label="最新の状態を取得"
            @click="retryConfirmation"
          />
        </div>
        <div :class="$style.body">
          <QallView v-if="getQallingState(channelId) === 'mainView'" />
          <ChannelViewContent
            v-else
            :channel-id="channelId"
            :entry-message-id="entryMessageId"
            :pinned-messages="pinnedMessages"
            :typing-users="typingUsers"
          />
        </div>
      </div>
    </template>
    <template #sidebar>
      <ThreadSidebar
        v-if="getQallingState(channelId) !== 'mainView'"
        :channel-id="channelId"
        :is-sidebar-opener-ready="isReady"
        :pinned-messages="pinnedMessages"
        :active-viewing-users="activeViewingUsers"
        :inactive-viewing-users="inactiveViewingUsers"
      />
    </template>
  </PrimaryViewFrame>
</template>

<script lang="ts" setup>
import { computed, toRef } from 'vue'

import EmptyState from '/@/components/UI/EmptyState.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import usePinnedMessages from '/@/composables/message/usePinnedMessages'
import { useQall } from '/@/composables/qall/useQall'
import useCurrentViewers from '/@/composables/useCurrentViewers'
import { useThreadsStore } from '/@/store/entities/threads'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

import ChannelViewContent from '../ChannelView/ChannelViewContent/ChannelViewContent.vue'
import PrimaryViewFrame from '../PrimaryViewFrame.vue'
import QallView from '../QallView/QallView.vue'
import ThreadHeader from './ThreadHeader/ThreadHeader.vue'
import ThreadSidebar from './ThreadSidebar/ThreadSidebar.vue'

const props = defineProps<{
  isReady: boolean
  channelId: ChannelId
  entryMessageId?: MessageId
}>()

const channelId = toRef(props, 'channelId')
const { threadsMap, threadConfirmations, confirmThread } = useThreadsStore()
const thread = computed(() => threadsMap.value.get(channelId.value))
const confirmation = computed(() =>
  threadConfirmations.value.get(channelId.value)
)
const retryConfirmation = () => confirmThread(channelId.value)
const pinnedMessages = usePinnedMessages(channelId)

const { activeViewingUsers, inactiveViewingUsers, typingUsers } =
  useCurrentViewers(channelId)
const { getQallingState } = useQall()
</script>

<style lang="scss" module>
.content {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.confirmation {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px;
}
.body {
  flex: 1;
  min-height: 0;
}
</style>
