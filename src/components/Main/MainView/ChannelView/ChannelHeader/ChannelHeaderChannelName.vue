<template>
  <div :class="$style.container">
    <span v-if="ancestorsPath.length === 0" :class="$style.currentHash">
      <slot name="icon">#</slot>
    </span>
    <span v-for="(ancestor, i) in ancestorsPath" :key="i">
      <router-link :to="ancestor.link" :class="$style.ancestor">
        <span v-if="i === 0" :class="$style.ancestorHash">
          <slot name="icon">#</slot>
        </span>
        <span>{{ isMobile ? ancestor.name[0] : ancestor.name }}</span>
      </router-link>
      <span
        :class="$style.ancestorSeparator"
        :data-is-primary="$boolAttr(pathInfoList.length <= 1)"
        >/</span
      >
    </span>
    <span :class="$style.current">
      <slot name="current">{{ currentChannelLastPath }}</slot>
    </span>
  </div>
</template>

<script lang="ts" setup>
import { computed, useSlots } from 'vue'

import useChannelPath from '/@/composables/useChannelPath'
import useResponsive from '/@/composables/useResponsive'
import { constructChannelPath } from '/@/router'
import type { ChannelId } from '/@/types/entity-ids'

const props = defineProps<{
  channelId: ChannelId
}>()

const { isMobile } = useResponsive()

const { channelIdToPath } = useChannelPath()

type ChannelPathInfo = {
  name: string
  link: string
}
/** 現在のチャンネルに至るまでのフルパスたち */
const pathInfoList = computed(
  (): ChannelPathInfo[] =>
    channelIdToPath(props.channelId)?.map((p, i, arr) => {
      const path = arr.slice(0, i + 1)
      return {
        name: p,
        link: constructChannelPath(path.join('/'))
      }
    }) ?? []
)

const slots = useSlots()
const ancestorsPath = computed(() =>
  slots['current'] ? pathInfoList.value : pathInfoList.value.slice(0, -1)
)
const currentChannelLastPath = computed(
  () => pathInfoList.value.at(-1)?.name ?? ''
)
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  height: 100%;
  word-break: keep-all;
  white-space: nowrap;
}
.ancestor {
  @include color-ui-secondary-inactive;
  @include size-body1;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    @include color-ui-secondary;

    .ancestorHash {
      @include color-ui-primary;
    }
  }
}
.ancestorSeparator {
  @include color-ui-secondary-inactive;
  &[data-is-primary] {
    @include color-ui-primary-inactive;
  }
  @include size-body1;
  margin: 0 0.125rem;
  user-select: none;
}
.current {
  @include size-h1;
  margin: 0 0.125rem;
}
.currentHash {
  @include size-h1;
  user-select: none;
  margin-right: 0.125rem;
}
.ancestorHash {
  @include color-ui-primary-inactive;
  @include size-h1;
  margin-right: 0.125rem;
  user-select: none;
}
</style>
