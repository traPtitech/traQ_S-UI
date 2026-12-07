<template>
  <div
    :role="isClickable ? 'button' : 'img'"
    :class="[$style.container]"
    :style="styles.container"
    @click="onClick"
  >
    <img
      v-if="lazy && iconUrl"
      :class="$style.image"
      :src="iconUrl"
      alt=""
      loading="lazy"
    />
    <div v-if="hasNotification" :class="$style.indicator">
      <NotificationIndicator :size="indicatorSize" />
    </div>
    <div v-if="isInactive" :class="$style.mask" />
  </div>
</template>

<script lang="ts" setup>
import { computed, reactive, toRef, watch } from 'vue'

import NotificationIndicator from '/@/components/UI/NotificationIndicator.vue'
import { useUserModalOpener } from '/@/composables/modal/useUserModalOpener'
import { buildUserIconPath } from '/@/lib/apis'
import { useMeStore } from '/@/store/domain/me'
import { useUsersStore } from '/@/store/entities/users'
import type { FileId, UserId } from '/@/types/entity-ids'

export type IconSize =
  200 | 160 | 100 | 64 | 48 | 44 | 40 | 36 | 32 | 28 | 24 | 20

const props = withDefaults(
  defineProps<{
    userId: UserId
    fallbackIconFileId?: FileId
    size?: IconSize
    indicatorSize?: number
    preventModal?: boolean
    hasNotification?: boolean
    isInactive?: boolean
    lazy?: boolean
  }>(),
  {
    size: 36,
    indicatorSize: 10,
    preventModal: false,
    hasNotification: false,
    isInactive: false
  }
)

const { detail, myId } = useMeStore()
const { usersMap, fetchUser } = useUsersStore()

watch(
  () => props.userId,
  userId => {
    if (!userId) return
    fetchUser({ userId })
  },
  { immediate: true }
)

const user = computed(() =>
  props.userId === myId.value ? detail.value : usersMap.value.get(props.userId)
)
const userIconFileId = computed(
  () => user.value?.iconFileId ?? props.fallbackIconFileId ?? ''
)
const iconUrl = computed(() =>
  userIconFileId.value ? buildUserIconPath(userIconFileId.value) : undefined
)
const styles = reactive({
  container: computed(() => ({
    width: `${props.size}px`,
    height: `${props.size}px`,
    backgroundImage:
      props.lazy || !iconUrl.value ? undefined : `url(${iconUrl.value})`
  }))
})

const { isClickable, openModal } = useUserModalOpener(
  toRef(props, 'userId'),
  toRef(props, 'preventModal')
)

const onClick = (event: MouseEvent) => {
  if (props.preventModal) return

  event.preventDefault()
  event.stopPropagation()
  openModal()
}
</script>

<style lang="scss" module>
.container {
  @include color-ui-secondary;
  position: relative;
  border-radius: 100vw;
  flex: {
    shrink: 0;
    grow: 0;
  }
  background: {
    position: center;
    repeat: no-repeat;
    size: cover;
  }
  &[role='button'] {
    cursor: pointer;
  }
}
.image {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  object-fit: cover;
}
.indicator {
  position: absolute;
  top: 0;
  right: 0;
}
.mask {
  @include background-primary;
  width: 100%;
  height: 100%;
  border-radius: 100vw;
  opacity: 0.5;
}
</style>
