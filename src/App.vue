<template>
  <div
    :class="$style.app"
    :data-is-mobile="$boolAttr(isMobile)"
    :style="{ '--connection-banner-height': bannerHeight + 'px' }"
    :data-connection-status="connectionStatus"
  >
    <ConnectionStatusBanner
      ref="banner"
      :class="$style.connectionBanner"
      :status="connectionStatus"
    />
    <router-view v-slot="{ Component }">
      <keep-alive>
        <component :is="Component" />
      </keep-alive>
    </router-view>
    <ModalContainer />
    <ToastContainer />
    <StampPickerContainer />
  </div>
</template>

<script lang="ts">
import type { Ref } from 'vue'
import { computed, useTemplateRef, watch, watchEffect } from 'vue'

import useDocumentTitle from '/@/composables/document/useDocumentTitle'
import useHtmlDataset from '/@/composables/document/useHtmlDataset'
import { useThemeVariables } from '/@/composables/document/useThemeVariables'
import { useBeforeUnload } from '/@/composables/dom/useBeforeUnload'
import useResponsive from '/@/composables/useResponsive'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useThemeSettings } from '/@/store/app/themeSettings'
import { useTts } from '/@/store/app/tts'

const useQallConfirmer = () => {
  //TODO: 適切な変数にする
  const isCurrentDevice = computed(() => false)

  useBeforeUnload(isCurrentDevice)
}

const useThemeObserver = () => {
  const { currentTheme } = useThemeSettings()
  const themeColor = computed(() => currentTheme.value.browser.themeColor)

  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  const $themeColor = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  )!
  $themeColor.content = themeColor.value

  watchEffect(() => {
    if ($themeColor.content !== themeColor.value) {
      $themeColor.content = themeColor.value
    }
  })

  const codeHighlight = computed(
    () => currentTheme.value.markdown.codeHighlight
  )
  useHtmlDataset('codeHighlight', codeHighlight)

  const stampEdge = computed(() => currentTheme.value.specific.stampEdgeEnable)
  useHtmlDataset('stampEdge', stampEdge)
}

const useEcoModeObserver = () => {
  const { ecoMode } = useBrowserSettings()
  useHtmlDataset('ecoMode', ecoMode)
}

const useThemeStyleTag = (style: Ref<Record<string, string>>) => {
  const styleText = computed(
    () =>
      `:root {
${Object.entries(style.value)
  .map(([key, value]) => `${key}:${value}`)
  .join(';')}
}`
  )

  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  const themeStyleTag = document.getElementById('theme-style')!
  watchEffect(() => {
    themeStyleTag.textContent = styleText.value
  })
}
</script>

<script lang="ts" setup>
import { useElementSize } from '@vueuse/core'

import ConnectionStatusBanner from '/@/components/ConnectionStatusBanner.vue'
import StampPickerContainer from '/@/components/Main/StampPicker/StampPickerContainer.vue'
import ModalContainer from '/@/components/Modal/ModalContainer.vue'
import ToastContainer from '/@/components/Toast/ToastContainer.vue'
import { useConnectionStatus } from '/@/composables/useConnectionStatus'
import { provideNotificationRegistration } from '/@/composables/useNotificationRegistration'
import { useTelemetrySnapshots } from '/@/composables/useTelemetrySnapshots'
import { useWebSocketConnection } from '/@/composables/useWebSocketConnection'
import { ws } from '/@/lib/websocket'
import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import { useMeStore } from '/@/store/domain/me'

const banner = useTemplateRef('banner')
const { height: bannerHeight } = useElementSize(banner)

const { retrying } = useMeStore()
const connectionStatus = useConnectionStatus(ws, retrying)
const { featureFlags } = useFeatureFlagSettings()

useWebSocketConnection()
provideNotificationRegistration()
useTelemetrySnapshots()

watch(
  () => featureFlags.value.contain_strict_alternate.enabled,
  enabled => {
    document.body.style.setProperty(
      '--contain-strict',
      enabled ? 'inline-size layout paint style' : 'strict'
    )
  },
  { immediate: true }
)

useTts()

const { isMobile } = useResponsive()

useDocumentTitle()
useQallConfirmer()

useThemeObserver()
useEcoModeObserver()

const themeVariables = useThemeVariables()
useThemeStyleTag(themeVariables)
</script>

<style lang="scss" module>
@property --connection-banner-offset {
  syntax: '<length>';
  inherits: true;
  initial-value: 0px;
}

.app {
  @include background-secondary;
  position: fixed;
  top: 0;
  right: 0;
  width: 100%;
  height: 100%;
  padding-top: var(--connection-banner-offset, 0px);
  padding-bottom: env(safe-area-inset-bottom);

  &[data-connection-status] {
    --connection-banner-offset: var(--connection-banner-height);
  }

  @media (prefers-reduced-motion: no-preference) {
    html[data-eco-mode='false'] & {
      transition: --connection-banner-offset 250ms ease;
    }
  }
}

.connectionBanner {
  position: absolute;
  inset: auto 0 100%;
  transform: translateY(var(--connection-banner-offset, 0px));
}
</style>
