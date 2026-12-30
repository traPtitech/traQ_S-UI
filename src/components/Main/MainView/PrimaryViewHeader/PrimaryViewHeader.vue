<template>
  <header :class="$style.container">
    <div :class="$style.headerContainer">
      <PopupNavigator
        v-if="isMobile"
        :class="$style.icon"
        @click-icon="openNav"
      />
      <h2 :class="$style.headerBody">
        <slot name="header" />
      </h2>
    </div>
    <slot :class="$style.tools" name="tools" />
  </header>
</template>

<script lang="ts" setup>
import PopupNavigator from '/@/components/Main/PopupNavigator/PopupNavigator.vue'
import useNavigationController from '/@/composables/mainView/useNavigationController'
import useResponsive from '/@/composables/useResponsive'

const { isMobile } = useResponsive()
const { openNav } = useNavigationController()
</script>

<style lang="scss" module>
// 接続バーの表示中もメッセージ一覧の上端を固定する
$headerHeight: max(48px, 80px - var(--connection-banner-offset, 0px));

.container {
  @include background-primary;
  @include color-ui-primary;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: $headerHeight;
  width: 100%;
  flex: 0 0 $headerHeight;
  padding: 0 16px;
  border-bottom: 2px solid $theme-ui-tertiary-default;
  contain: layout;
}
.icon {
  @include color-ui-primary;
  flex-shrink: 0;
  height: 36px;
  width: 36px;
  margin-right: 8px;
}
.headerBody {
  width: 100%;
  min-width: 0;
  user-select: none;
}
.headerContainer {
  display: flex;
  min-width: 0;
}
.tools {
  flex-shrink: 0;
}
</style>
