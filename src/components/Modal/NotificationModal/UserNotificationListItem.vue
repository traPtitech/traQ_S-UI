<template>
  <div :class="$style.container">
    <UserIcon :user-id="userId" lazy />
    <span :class="$style.name">{{ name }}</span>
    <AToggle
      v-model="value"
      :class="$style.toggle"
      :disabled="disabled"
      :aria-label="`${name}の通知設定`"
      :tabindex="disabled ? -1 : 0"
      @keydown.space.prevent="value = !value"
    />
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'

import AToggle from '/@/components/UI/AToggle.vue'
import UserIcon from '/@/components/UI/UserIcon.vue'
import { useUsersStore } from '/@/store/entities/users'
import type { UserId } from '/@/types/entity-ids'

const props = defineProps<{
  userId: UserId
  subscribed: boolean
  disabled: boolean
}>()

const emit = defineEmits<{
  (e: 'changeNotification', _userId: UserId, _val: boolean): void
}>()

const { usersMap } = useUsersStore()

const value = computed({
  get: () => props.subscribed,
  set: subscribed => {
    if (!props.disabled) emit('changeNotification', props.userId, subscribed)
  }
})
const name = computed(() => usersMap.value.get(props.userId)?.name ?? '')
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary;
  display: grid;
  grid-template-columns: 36px 1fr 44px;
  column-gap: 8px;
  align-items: center;
  width: 100%;
  height: 36px;
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toggle:focus-visible {
  outline: 2px solid $theme-accent-focus-default;
  outline-offset: 2px;
}
</style>
