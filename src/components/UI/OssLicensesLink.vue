<template>
  <a :class="$style.link" v-bind="linkAttributes">
    <span>OSS ライセンス</span>
    <AIcon name="open-in-new" mdi :size="14" aria-hidden="true" />
  </a>
</template>

<script lang="ts" setup>
import { LICENSES_URL } from '/@/lib/define'

import AIcon from './AIcon.vue'

const linkAttributes = LICENSES_URL
  ? {
      href: LICENSES_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-label': 'OSS ライセンス'
    }
  : {
      role: 'link',
      'aria-disabled': true
    }
</script>

<style lang="scss" module>
.link {
  @include color-ui-primary;
  @include size-body2;

  color: color-mix(
    in srgb,
    $theme-ui-secondary-default 65%,
    $theme-ui-primary-default
  );

  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 0 8px;
  border-radius: 4px;

  span {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
}
</style>
