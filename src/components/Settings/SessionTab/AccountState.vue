<template>
  <section>
    <h3 :class="$style.header">アカウント</h3>
    <div>
      <FormButton
        label="ログアウト"
        :class="$style.logout"
        type="secondary"
        is-danger
        :disabled="isLoggingOut"
        @click="logout()"
      />
      <FormButton
        label="全セッション破棄"
        is-danger
        :disabled="isLoggingOut"
        @click="onSessionDelete"
      />
    </div>
  </section>
</template>

<script lang="ts" setup>
import FormButton from '/@/components/UI/FormButton.vue'
import { useMeStore } from '/@/store/domain/me'

const { logout, isLoggingOut } = useMeStore()

const onSessionDelete = () => {
  if (
    window.confirm(
      'ログイン中のセッションを全て破棄します。（実行するとログアウトされます）'
    )
  ) {
    return logout({ allSession: true })
  }
}
</script>

<style lang="scss" module>
.header {
  margin-bottom: 4px;
}

.logout {
  margin-right: 8px;
  margin-bottom: 8px;
}
</style>
