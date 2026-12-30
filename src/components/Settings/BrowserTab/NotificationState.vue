<template>
  <div :class="$style.container">
    <div :class="$style.description">
      <h3>この端末/ブラウザでの通知許可</h3>
      <div>
        <FormButton
          v-if="permission === 'default'"
          label="設定"
          @click="requestPermission"
        />
        <p v-else-if="state === 'pending'">
          通知を受信する端末として登録しています
        </p>
        <template v-else-if="state === 'failed' || state === 'slow'">
          <p>
            {{
              state === 'failed'
                ? '通知を受け取る端末の登録に失敗しました'
                : '端末の登録に時間がかかっています'
            }}
          </p>
          <FormButton label="再試行" @click="retry" />
        </template>
        <p v-else>ブラウザや端末の設定から変更できます</p>
      </div>
    </div>
    <div>
      <AToggle :model-value="permission === 'granted'" disabled />
    </div>
  </div>
</template>

<script lang="ts" setup>
import AToggle from '/@/components/UI/AToggle.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import {
  deviceRegistration,
  notificationPermission
} from '/@/lib/notification/notification'

const { permission, requestPermission } = notificationPermission
const { state, retry } = deviceRegistration
</script>

<style lang="scss" module>
.container {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
}

.description {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
</style>
