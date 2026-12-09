<template>
  <transition name="zoom" appear>
    <!-- https://github.com/vuejs/rfcs/blob/master/active-rfcs/0017-transition-as-root.md -->
    <div v-if="shouldShow" :class="$style.container">
      <AuthenticateModal :class="$style.card">
        <LoginForm
          v-if="type === 'login'"
          :external-login="externalLogin"
          :sign-up-allowed="signUpAllowed"
        />
        <RegistrationForm v-if="type === 'registration'" />
        <ConsentForm v-if="type === 'consent'" />
      </AuthenticateModal>
      <OssLicensesLink :class="$style.licenses" />
    </div>
  </transition>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

import OssLicensesLink from '/@/components/UI/OssLicensesLink.vue'
import useVersion from '/@/composables/useVersion'
import { RouteName } from '/@/router'
import type { PageType } from '/@/views/AuthPage.vue'

import AuthenticateModal from './AuthenticateModal.vue'
import ConsentForm from './ConsentForm/ConsentForm.vue'
import LoginForm from './LoginForm.vue'
import RegistrationForm from './RegistrationForm.vue'

const props = withDefaults(
  defineProps<{
    type?: PageType
    show?: boolean
  }>(),
  {
    type: RouteName.Login,
    show: false
  }
)

const needVersionFetch = computed(
  () => props.type === 'login' || props.type === 'registration'
)
// ログイン画面が表示されるときにlayout shiftが起こらないように取得後に表示する
const { externalLogin, signUpAllowed } = useVersion(needVersionFetch)

const shouldShow = computed(
  () =>
    props.show &&
    ((props.type === 'login' && externalLogin.value) ||
      (props.type === 'registration' && signUpAllowed.value) ||
      props.type === 'consent')
)
</script>

<style lang="scss" module>
.container {
  width: 100%;
  height: 100%;
  display: grid;
  // 画面が低いときは上下の余白を詰め、フォームとリンクの高さを確保する。
  grid-template: minmax(0, 1fr) auto 1fr / minmax(0, 1fr);
  justify-items: center;
  overflow: auto;
  padding-inline: 24px;
  scrollbar-gutter: stable;
}

.card {
  grid-row: 2;
}

.licenses {
  grid-row: 3;
  align-self: start;
}

.container .licenses:focus-visible {
  outline-offset: -2px;
}
</style>
