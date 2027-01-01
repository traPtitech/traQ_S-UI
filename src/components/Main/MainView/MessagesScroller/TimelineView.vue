<template>
  <ScrollLoadingBar :class="$style.loading" :show="!!state.loading" />
  <NativeMessageList
    ref="scroller"
    :message-ids="state.ids"
    :stage-latest="stageLatest"
    :synchronized="state.synchronized"
    :has-older="state.hasOlder"
    :has-newer="state.hasNewer"
    :busy="!!state.loading || !!state.failed"
    :entry-message-id="entryMessageId"
    :retained-id="editingMessageId"
    @load="timeline.load"
    @anchor="timeline.setAnchor"
    @latest-visible="id => emit('latestVisible', id)"
  >
    <template #default="row">
      <slot v-bind="row" />
    </template>
  </NativeMessageList>
  <button
    v-if="state.failed"
    type="button"
    :class="$style.retry"
    @click="retry"
  >
    メッセージを再読み込み
  </button>
</template>

<script lang="ts" setup>
import { computed, nextTick, useTemplateRef } from 'vue'

import { provideMessageDisplayStates } from '/@/composables/message/useMessageDisplayState'
import type { Timeline } from '/@/lib/timeline/timeline'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'
import type { MessageId } from '/@/types/entity-ids'

import ScrollLoadingBar from '../ScrollLoadingBar.vue'
import NativeMessageList from './NativeMessageList.vue'

const props = defineProps<{
  timeline: Timeline
  entryMessageId?: MessageId
  stageLatest?: boolean
}>()

const emit = defineEmits<{ latestVisible: [id: MessageId | undefined] }>()

provideMessageDisplayStates()

const { state } = props.timeline
const { editingMessageId } = useMessageEditingStateStore()
const scroller = useTemplateRef('scroller')

const scrollToLatest = async () => {
  if (state.hasNewer || state.failed === 'latest') {
    await props.timeline.load('latest')
    if (state.failed) return
    await nextTick()
  }

  scroller.value?.scrollToLatest()
}

const retry = () => {
  if (state.failed === 'latest') return scrollToLatest()
  if (state.failed) return props.timeline.load(state.failed)
}

defineExpose({
  scrollToLatest,
  farFromBottom: computed(() => scroller.value?.farFromBottom ?? false)
})
</script>

<style lang="scss" module>
.loading {
  position: absolute;
  inset: 0 0 auto;
  height: 12px;
  z-index: $z-index-message-loading;
}

.retry {
  @include background-primary;
  @include color-ui-primary;
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 16px;
  border-radius: 8px;
  cursor: pointer;
}
</style>
