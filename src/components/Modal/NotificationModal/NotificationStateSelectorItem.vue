<template>
  <button
    type="button"
    :class="$style.container"
    :aria-pressed="isSelected"
    :aria-disabled="disabled || undefined"
    @click="onClick"
  >
    <AIcon :class="$style.icon" :name="info.icon" />
    <span :class="$style.title">{{ info.title }}</span>
    <span :class="$style.description">{{ info.description }}</span>
  </button>
</template>

<script lang="ts" setup>
import { ChannelSubscribeLevel, ThreadSubscribeLevel } from '@traptitech/traq'

import { computed } from 'vue'

import AIcon from '/@/components/UI/AIcon.vue'

const props = withDefaults(
  defineProps<{
    subscriptionLevel: ThreadSubscribeLevel
    isSelected?: boolean
    disabled?: boolean
  }>(),
  {
    isSelected: false,
    disabled: false
  }
)
type SubscribeLevelInfo = {
  title: string
  description: string
  icon: string
}
const subscribeLevelInfoMap = {
  [ThreadSubscribeLevel.inherit]: {
    title: '継承',
    description:
      '親チャンネルで指定したスレッド用の通知設定を使用します。親チャンネルにスレッド用の通知設定が無い場合は、親チャンネル自体の通知設定を使用します。',
    icon: 'notified-or-subscribed'
  },
  [ChannelSubscribeLevel.notified]: {
    title: '通知オン',
    description: '新規メッセージの通知を送信します',
    icon: 'notified'
  },
  [ChannelSubscribeLevel.subscribed]: {
    title: '未読のみ管理',
    description:
      '新規メッセージの有無をチャンネルリストに表示し、通知は送信しません',
    icon: 'subscribed'
  },
  [ChannelSubscribeLevel.none]: {
    title: 'なし',
    description: '未読の管理・通知を行いません',
    icon: 'not-subscribed'
  }
} satisfies Record<ThreadSubscribeLevel, SubscribeLevelInfo>

const info = computed(() => subscribeLevelInfoMap[props.subscriptionLevel])
const emit = defineEmits<{ click: [] }>()
const onClick = () => {
  if (!props.disabled) emit('click')
}
</script>

<style lang="scss" module>
.container {
  @include color-ui-primary-inactive;
  display: grid;
  grid-template:
    'icon title' 24px
    '.... description' 1fr /
    24px 1fr;
  column-gap: 16px;
  width: 100%;
  text-align: left;
  user-select: none;
  cursor: pointer;

  &[aria-pressed='false']:not([aria-disabled]):hover {
    @include color-ui-primary;
  }
  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
  }
  &[aria-pressed='true'] {
    @include color-accent-primary;
  }
  &[aria-disabled] {
    cursor: default;
  }
}
.icon {
  @include size-body1;
  grid-area: icon;
}
.title {
  font: {
    size: 1rem;
    weight: bold;
  }
  grid-area: title;
}
.description {
  @include color-ui-primary;
  @include size-caption;
  grid-area: description;
}
</style>
