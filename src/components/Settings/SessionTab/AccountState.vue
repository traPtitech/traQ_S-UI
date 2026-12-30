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
        @click="onLogoutClick(false)"
      />
      <FormButton
        label="全セッション破棄"
        is-danger
        :disabled="isLoggingOut"
        @click="onLogoutClick(true)"
      />
    </div>
  </section>
</template>

<script lang="ts" setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import FormButton from '/@/components/UI/FormButton.vue'
import { useMeStore } from '/@/store/domain/me'

const router = useRouter()
const { logout } = useMeStore()

const isLoggingOut = ref(false)

const onLogoutClick = async (allSession: boolean) => {
  if (isLoggingOut.value) return

  if (
    allSession &&
    !window.confirm(
      'ログイン中のセッションを全て破棄します。（実行するとログアウトされます）'
    )
  ) {
    return
  }

  isLoggingOut.value = true

  try {
    await logout({ allSession })
    await router.push('/login')
  } finally {
    isLoggingOut.value = false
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
