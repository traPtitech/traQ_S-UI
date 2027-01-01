<template>
  <div :class="$style.container">
    <div :class="$style.description">
      <h3>この端末/ブラウザでの通知</h3>
      <div>
        <FormButton
          v-if="permission === 'default'"
          label="設定"
          @click="requestPermission"
        />
        <p v-else-if="registrationState === 'registering'">
          通知を登録しています
        </p>
        <template
          v-else-if="
            registrationState === 'failed' || registrationState === 'slow'
          "
        >
          <p>
            {{
              registrationState === 'failed'
                ? '通知の登録に失敗しました'
                : '通知の登録に時間がかかっています'
            }}
          </p>
          <FormButton label="再試行" @click="retryRegistration" />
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
import { onMounted } from 'vue'

import AToggle from '/@/components/UI/AToggle.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import { useNotificationRegistration } from '/@/composables/useNotificationRegistration'

const {
  permission,
  registrationState,
  requestPermission,
  retryRegistration,
  refreshPermission
} = useNotificationRegistration()

onMounted(refreshPermission)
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
