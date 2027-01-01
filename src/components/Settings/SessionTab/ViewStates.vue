<template>
  <section>
    <h3 :class="$style.header">
      他端末/ブラウザで最新のメッセージを開いているチャンネル
    </h3>
    <ul v-if="monitoringChannelStrings.length > 0" :class="$style.list">
      <li v-for="channel in monitoringChannelStrings" :key="channel">
        {{ channel }}
      </li>
    </ul>
    <p v-else>他端末/ブラウザで開いているチャンネルはありません。</p>
  </section>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

import useChannelPath from '/@/composables/useChannelPath'
import { setFallbackForNullishOrOnError } from '/@/lib/basic/fallback'
import { fallbackChannelPath } from '/@/lib/config'
import { useViewStatesStore } from '/@/store/domain/viewStates'
import { useChannelsStore } from '/@/store/entities/channels'

const { monitoringChannels, ensureViewStates } = useViewStatesStore()
const { ensureChannels } = useChannelsStore()

ensureChannels()
ensureViewStates()

const { channelIdToPathString } = useChannelPath()

const monitoringChannelStrings = computed(() =>
  [...monitoringChannels.value.values()].map(channelId =>
    setFallbackForNullishOrOnError(fallbackChannelPath).exec(() =>
      channelIdToPathString(channelId, true)
    )
  )
)
</script>

<style lang="scss" module>
.header {
  margin-bottom: 4px;
}

ul.list {
  list-style: disc;
  margin-left: 0;
  padding-left: 24px;
}
</style>
