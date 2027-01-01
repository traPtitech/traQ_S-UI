<template>
  <div v-if="isLoginCheckDone" :class="$style.container">
    <component :is="isMobile ? MobileSettingModal : DesktopSettingModal">
      <router-view v-if="isSettingsRoute" />
    </component>
  </div>
  <div v-else />
</template>

<script lang="ts">
import type { Ref } from 'vue'
import { computed, ref, toRef, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'

import useResponsive from '/@/composables/useResponsive'
import { RouteName } from '/@/router'
import { defaultSettingsName } from '/@/router/settings'

import useRequireLogin from './composables/useRequireLogin'

const useSettingsRootPathWatcher = (
  isMobile: Ref<boolean>,
  settingsRootShown: Ref<boolean>
) => {
  const route = useRoute()
  const router = useRouter()
  const redirectOrMarkRootIfNeeded = () => {
    if (route.name !== RouteName.Settings) {
      return
    }
    if (isMobile.value) {
      settingsRootShown.value = true
    } else {
      router.replace({ name: defaultSettingsName })
    }
  }
  watch([toRef(route, 'name'), isMobile], redirectOrMarkRootIfNeeded, {
    immediate: true
  })
}
</script>

<script lang="ts" setup>
import DesktopSettingModal from '/@/components/Settings/DesktopSetting.vue'
import MobileSettingModal from '/@/components/Settings/MobileSetting.vue'

const { isMobile } = useResponsive()
const route = useRoute()
const isSettingsRoute = computed(() =>
  route.matched.some(record => record.name === RouteName.Settings)
)

const settingsRootShown = ref(false)
onBeforeRouteLeave(() => {
  settingsRootShown.value = false
})

useSettingsRootPathWatcher(isMobile, settingsRootShown)

// ログイン必要ルート
const { isLoginCheckDone } = useRequireLogin()
</script>

<style lang="scss" module>
.container {
  width: 100%;
  height: 100%;
}
</style>
