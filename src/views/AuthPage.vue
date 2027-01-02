<template>
  <AuthenticateMainView :show="show" :type="type" />
</template>

<script lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import useRedirectParam from '/@/components/Authenticate/composables/useRedirectParam'
import { RouteName } from '/@/router'

import useLoginCheck from './composables/useLoginCheck'

export type PageType =
  | RouteName.Login
  | RouteName.ResetPassword
  | RouteName.Registration
  | RouteName.Consent

const usePageSwitch = (props: { type: PageType }) => {
  const router = useRouter()
  const { redirect } = useRedirectParam()
  const show = ref(false)

  const applyLoginResult = (isLoggedIn: boolean) => {
    if (props.type === RouteName.Consent) {
      if (isLoggedIn) {
        show.value = true
        return
      }

      // OAuth認可画面に入る前にログインさせる
      // ログインしたら戻ってくる
      router.replace({
        name: RouteName.Login,
        query: { redirect: `${location.pathname}${location.search}` }
      })
      return
    }

    if (isLoggedIn) {
      redirect()
      return
    }

    show.value = true
  }

  useLoginCheck(applyLoginResult, () => props.type)

  return show
}
</script>

<script lang="ts" setup>
import AuthenticateMainView from '/@/components/Authenticate/AuthenticateMainView.vue'

const props = withDefaults(
  defineProps<{
    type?: PageType
  }>(),
  {
    type: RouteName.Login
  }
)

const show = usePageSwitch(props)
</script>
