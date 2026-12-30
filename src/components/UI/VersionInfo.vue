<template>
  <div :class="$style.container">
    <div @click="onClick">
      <div :class="$style.title">traQ</div>
      <div :title="clientVersionTitle">Client: v{{ clientVersion }}</div>
      <div>Server: {{ serverVersion ?? '-----' }}</div>
    </div>
    <OssLicensesLink />
  </div>
</template>

<script lang="ts">
import { computed, ref, watchEffect } from 'vue'

import useVersion from '/@/composables/useVersion'
import { getFullDayWithTimeString } from '/@/lib/basic/date'
import { BUILD_TIME, COMMIT_HASH, VERSION } from '/@/lib/define'

const formatBuildTime = (isoString: string | null) => {
  if (!isoString) return null

  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return null

  return getFullDayWithTimeString(date)
}

const buildClientVersionTitle = (
  commitHash: string | null,
  buildTime: string | null
) => {
  const lines: string[] = []

  if (commitHash) {
    lines.push(`Commit: ${commitHash}`)
  }

  const formattedBuildTime = formatBuildTime(buildTime)
  if (formattedBuildTime) {
    lines.push(`Built: ${formattedBuildTime}`)
  }

  return lines.length > 0 ? lines.join('\n') : undefined
}

const useManualUpdateCheck = () => {
  const threshold = 5
  const checkUpdate = async () => {
    const r = await navigator.serviceWorker.getRegistration()
    await r?.update()

    // eslint-disable-next-line no-console
    console.log('Ran update check')
  }

  const clickedCount = ref(0)
  const onClick = () => {
    clickedCount.value++
  }
  watchEffect(() => {
    if (clickedCount.value > threshold) {
      checkUpdate()
      clickedCount.value = 0
    }
  })

  return { onClick }
}
</script>

<script lang="ts" setup>
import OssLicensesLink from './OssLicensesLink.vue'

const { version: serverVersionData } = useVersion()
const serverVersion = computed(() => serverVersionData.value?.version)

const { onClick } = useManualUpdateCheck()

const clientVersion = VERSION
const clientVersionTitle = buildClientVersionTitle(COMMIT_HASH, BUILD_TIME)
</script>

<style lang="scss" module>
.container {
  @include color-ui-tertiary;
  width: 100%;
  text-align: center;
}

.title {
  font-weight: bold;
}
</style>
