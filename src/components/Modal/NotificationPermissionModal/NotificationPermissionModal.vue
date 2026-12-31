<template>
  <ModalFrame
    title="通知を有効にしますか？"
    subtitle="メッセージを受信したときに、この端末に通知が届くようになります。"
  >
    <div :class="$style.content">
      <p>あとから 設定 &gt; ブラウザ でも変更できます。</p>
      <div :class="$style.buttonContainer">
        <FormButton label="通知しない" type="tertiary" @click="decline" />
        <FormButton label="通知を有効にする" type="primary" @click="allow" />
      </div>
    </div>
  </ModalFrame>
</template>

<script lang="ts" setup>
import { onBeforeUnmount } from 'vue'

import FormButton from '/@/components/UI/FormButton.vue'
import {
  declineNotificationPrompt,
  requestNotificationPermission
} from '/@/lib/notification/notification'
import { useModalStore } from '/@/store/ui/modal'

import ModalFrame from '../Common/ModalFrame.vue'

const { clearModal } = useModalStore()

let decided = false

const decline = () => {
  decided = true
  declineNotificationPrompt()
  clearModal()
}

const allow = async () => {
  decided = true
  const permission = requestNotificationPermission()
  clearModal()
  try {
    if ((await permission) !== 'granted') {
      declineNotificationPrompt()
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Notification] failed to request permission', e)
    declineNotificationPrompt()
  }
}

onBeforeUnmount(() => {
  if (!decided) {
    declineNotificationPrompt()
  }
})
</script>

<style lang="scss" module>
.content {
  display: flex;
  flex-direction: column;
  gap: 32px;
}
.buttonContainer {
  display: flex;
  justify-content: flex-end;
  gap: 16px;
}
</style>
