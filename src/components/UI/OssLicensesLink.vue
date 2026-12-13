<template>
  <span :class="$style.links">
    <a :class="[$style.link, $style.label]" v-bind="linkAttributes">
      OSS ライセンス
    </a>
    <a
      :class="[$style.link, $style.iconLink]"
      v-bind="linkAttributes"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="OSS ライセンスを新しいタブで開く"
    >
      <AIcon
        :class="$style.icon"
        name="open-in-new"
        mdi
        :size="14"
        aria-hidden="true"
      />
    </a>
  </span>
</template>

<script lang="ts" setup>
import { LICENSES_URL } from '/@/lib/define'

import AIcon from './AIcon.vue'

const linkAttributes = LICENSES_URL
  ? { href: LICENSES_URL }
  : {
      role: 'link',
      'aria-disabled': true
    }
</script>

<style lang="scss" module>
.links {
  @include size-body2;

  display: inline-flex;
  align-items: center;
}

.link {
  @include color-ui-primary;

  color: color-mix(
    in srgb,
    $theme-ui-secondary-default 65%,
    $theme-ui-primary-default
  );

  display: flex;
  align-items: center;
  min-height: 44px;
  border-radius: 4px;

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }
}

.label {
  padding-inline: 8px 2px;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.iconLink {
  padding-inline: 2px 8px;
}

.icon {
  transform: translateY(2.5px);
}
</style>
