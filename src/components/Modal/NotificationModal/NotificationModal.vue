<template>
  <ModalFrame
    ref="modalFrame"
    title="通知設定"
    :subtitle="channelPathString"
    icon-name="notified-or-subscribed"
  >
    <ModalSection title="自分の通知設定">
      <ThreadNotificationStateSelector
        v-if="isThread"
        :key="channelId"
        :channel-id="channelId"
      />
      <NotificationStateSelector v-else :channel-id="channelId" />
    </ModalSection>
    <ModalSection
      title="他ユーザーの通知設定"
      :description="
        isThread
          ? 'オンにすると、このスレッドの未読管理と通知が有効になります。オンからオフにすると、通知や未読管理が無効になります（親チャンネルの設定が継承されてオンだった場合も、オフになります）'
          : 'このチャンネルのメッセージの通知がユーザーに送られるか選択できます（通知を送る場合、未読管理も有効になります）'
      "
    >
      <UserNotificationList
        v-if="channelId && modalMounted"
        :key="channelId"
        :channel-id="channelId"
      />
    </ModalSection>
  </ModalFrame>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import useRestoreChannelFocus from '/@/composables/modal/useRestoreChannelFocus'
import useChannelPath from '/@/composables/useChannelPath'
import type { ChannelId } from '/@/types/entity-ids'

import ModalFrame from '../Common/ModalFrame.vue'
import ModalSection from '../Common/ModalSection.vue'
import NotificationStateSelector from './NotificationStateSelector.vue'
import ThreadNotificationStateSelector from './ThreadNotificationStateSelector.vue'
import UserNotificationList from './UserNotificationList.vue'

const props = defineProps<{
  channelId: ChannelId
  isThread?: boolean
}>()

useRestoreChannelFocus(props.channelId, !!props.isThread)
const { channelIdToPathString } = useChannelPath()
const channelPathString = computed(
  () => channelIdToPathString(props.channelId, true) ?? ''
)

const modalMounted = ref(false)

let timer: number
onBeforeUnmount(() => window.clearTimeout(timer))
onMounted(() => {
  timer = window.setTimeout(() => {
    modalMounted.value = true
  }, 0)
})
</script>

<style lang="scss" module></style>
