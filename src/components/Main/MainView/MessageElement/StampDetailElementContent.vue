<template>
  <div :class="$style.clickable" @click="openModal">
    <bdi>{{ removeInvisibleCharacters(displayName) }}</bdi>
    <span :class="$style.tails">
      <span v-if="count > 1" :class="$style.numberWrap">
        <SpinNumber :value="count" />
      </span>
      <slot />
    </span>
  </div>
</template>

<script lang="ts" setup>
import { computed, toRef } from 'vue'

import SpinNumber from '/@/components/UI/SpinNumber.vue'
import { useUserModalOpener } from '/@/composables/modal/useUserModalOpener'
import { makeInvisibleCharactersRemover } from '/@/lib/basic/string'
import { useUsersStore } from '/@/store/entities/users'
import type { UserId } from '/@/types/entity-ids'

const props = defineProps<{
  userId: UserId
  count: number
}>()

const { usersMap } = useUsersStore()
const user = computed(() => usersMap.value.get(props.userId))
const displayName = computed(() => user.value?.displayName ?? 'unknown')

const { openModal } = useUserModalOpener(toRef(props, 'userId'))

const removeInvisibleCharacters = makeInvisibleCharactersRemover()
</script>

<style lang="scss" module>
.clickable {
  display: inline;
  word-break: break-all;
  cursor: pointer;

  // Webkitではtext-autospaceの空白が幅計算に含まれないため、改行が発生し、レイアウトが崩れる
  // そのため、Webkitではtext-autospaceを無効化する
  @supports (-webkit-nbsp-mode: space) {
    text-autospace: no-autospace;
  }
}
.numberWrap {
  display: inline-flex;
  height: 1.5rem;
  margin-left: 0.2em;
  overflow: hidden;
  &::before {
    content: '(';
    display: block;
  }
  &::after {
    content: ')';
    display: block;
  }
}
.tails {
  display: inline-block;
}
</style>
