<template>
  <PrimaryViewHeader>
    <template #header>
      <div :class="$style.header">
        <ChannelHeaderChannelName :channel-id="channelId" />
        <ChannelHeaderRelationButton :key="channelId" :channel-id="channelId" />
        <ChannelHeaderTopic :class="$style.topic" :channel-id="channelId" />
      </div>
    </template>
    <template #tools>
      <ChannelHeaderTools :channel-id="channelId" />
    </template>
  </PrimaryViewHeader>
</template>

<script lang="ts" setup>
import PrimaryViewHeader from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeader.vue'
import type { ChannelId } from '/@/types/entity-ids'

import ChannelHeaderChannelName from './ChannelHeaderChannelName.vue'
import ChannelHeaderRelationButton from './ChannelHeaderRelationButton.vue'
import ChannelHeaderTools from './ChannelHeaderTools.vue'
import ChannelHeaderTopic from './ChannelHeaderTopic.vue'

defineProps<{
  channelId: ChannelId
}>()
</script>

<style lang="scss" module>
.header {
  $scrollbar-space: 8px;

  // 関連チャンネルボタンの背景より下にスクロールバーを通す
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  align-content: start;
  align-items: center;
  min-block-size: calc(1lh + $scrollbar-space);
  margin-block-end: -$scrollbar-space;
  overflow: auto hidden;
}
.topic {
  margin-left: 16px;
  [data-is-mobile] & {
    margin-left: 12px;
  }
}
</style>
