<template>
  <VirtualMessageList
    ref="list"
    :message-ids="ids"
    :has-older="!isReachedEnd"
    :has-newer="!isReachedLatest"
    :busy="isLoading || !stampsMapFetched"
    :retained-id="editingMessageId"
    :entry-message-id="entryMessageId"
    @scroll.passive="emit('scrollPassive')"
    @load="load"
  >
    <template #default="{ messageId }">
      <slot :message-id="messageId" />
    </template>
  </VirtualMessageList>
</template>

<script lang="ts">
import type { ComponentPublicInstance } from 'vue'

export interface MessageScrollerInstance extends ComponentPublicInstance {
  $el: HTMLDivElement
}
</script>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { useEventListener } from '@vueuse/core'

import { useStampsStore } from '/@/store/entities/stamps'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'

import VirtualMessageList from './VirtualMessageList.vue'
import type { MessageScrollerProps } from './messageScrollerProps'

const props = defineProps<MessageScrollerProps>()
const emit = defineEmits<{
  requestLoadFormer: []
  requestLoadLatter: []
  resetIsReachedLatest: []
  scrollPassive: []
}>()

const { stampsMapFetched } = useStampsStore()
const { editingMessageId } = useMessageEditingStateStore()
const list = useTemplateRef('list')

// 取得側が配列を直接更新しても、仮想リストが更新前のキーを参照できるようにする。
const ids = computed(() =>
  stampsMapFetched.value ? props.messageIds.slice() : []
)

const load = (direction: 'older' | 'newer') => {
  if (direction === 'older') emit('requestLoadFormer')
  else emit('requestLoadLatter')
}

useEventListener(document, 'visibilitychange', () => {
  if (document.visibilityState === 'visible') list.value?.schedule()
  emit('resetIsReachedLatest')
})
</script>
