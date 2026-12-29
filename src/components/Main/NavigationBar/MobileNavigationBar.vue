<template>
  <nav
    :class="$style.container"
    :data-has-ephemeral-content="
      $boolAttr(!!ephemeralNavigationSelectorState.currentNavigation)
    "
  >
    <MobileToolBox :class="$style.toolBox" />
    <div :class="$style.content">
      <NavigationContent
        :current-navigation="navigationSelectorState.currentNavigation"
      />
    </div>
    <div
      v-if="ephemeralNavigationSelectorState.currentNavigation"
      :class="$style.ephemeralContent"
    >
      <EphemeralNavigationContent
        transparent
        :current-ephemeral-navigation="
          ephemeralNavigationSelectorState.currentNavigation
        "
      />
    </div>
    <div :class="$style.selector">
      <NavigationSelector
        :current-navigation="navigationSelectorState.currentNavigation"
        :current-ephemeral-navigation="
          ephemeralNavigationSelectorState.currentNavigation
        "
        @navigation-change="onNavigationChange"
        @ephemeral-navigation-change="onEphemeralNavigationChange"
        @ephemeral-entry-remove="onEphemeralEntryRemove"
        @ephemeral-entry-add="onEphemeralEntryAdd"
      />
    </div>
  </nav>
</template>

<script lang="ts" setup>
import EphemeralNavigationContent from '/@/components/Main/NavigationBar/EphemeralNavigationContent/EphemeralNavigationContent.vue'
import NavigationSelector from '/@/components/Main/NavigationBar/MobileNavigationSelector.vue'
import MobileToolBox from '/@/components/Main/NavigationBar/MobileToolBox.vue'
import NavigationContent from '/@/components/Main/NavigationBar/NavigationContent.vue'

import useNavigation from './composables/useNavigation'

const {
  navigationSelectorState,
  ephemeralNavigationSelectorState,
  onNavigationChange,
  onEphemeralNavigationChange,
  onEphemeralEntryRemove,
  onEphemeralEntryAdd
} = useNavigation()
</script>

<style lang="scss" module>
.container {
  --navigation-padding: 16px;

  display: grid;
  grid-template:
    'toolbox' min-content
    'content' 1fr
    'selector' 60px;
  row-gap: 16px;
  width: 100%;
  height: 100%;
  padding: var(--navigation-padding);
  background: var(--specific-navigation-bar-mobile-background);

  &[data-has-ephemeral-content] {
    grid-template:
      'toolbox' min-content
      'content' 2fr
      'ephemeral-content' auto
      'selector' 60px;
  }
}
.toolBox,
.content,
.ephemeralContent,
.selector {
  border-radius: 4px;
  overflow: hidden;
}
.toolBox {
  grid-area: toolbox;
}
.content {
  @include background-secondary;

  --content-padding-left: 8px;
  --navigation-content-width: calc(
    var(--mobile-navigation-width) - 2 *
      var(--navigation-padding) - var(--content-padding-left)
  );

  grid-area: content;
  padding-left: var(--content-padding-left);
}
.ephemeralContent {
  @include background-secondary;
  grid-area: ephemeral-content;
  padding: {
    top: 4px;
    left: 4px;
    right: 4px;
  }
}
.selector {
  @include background-secondary;
  grid-area: selector;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding: 0 16px;
  flex-shrink: 0;
}
</style>
