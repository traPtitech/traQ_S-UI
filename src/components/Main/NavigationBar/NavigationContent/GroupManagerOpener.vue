<template>
  <NavigationContentContainer subtitle="ユーザーグループ">
    <RouterLink :to="groupsPath">
      <button :class="$style.button">
        <AIcon name="group" :class="$style.icon" />
        グループ管理
      </button>
    </RouterLink>
  </NavigationContentContainer>
</template>

<script lang="ts" setup>
import NavigationContentContainer from '/@/components/Main/NavigationBar/NavigationContentContainer.vue'
import AIcon from '/@/components/UI/AIcon.vue'
import { groupsPath } from '/@/router/groups'
</script>

<style lang="scss" module>
.button {
  @include color-ui-secondary;
  @include background-primary;
  display: flex;
  align-items: center;
  width: 100%;
  padding: 12px 16px;
  border-radius: 4px;
  font-weight: bold;
  cursor: pointer;
}
.icon {
  margin-right: 4px;
}
</style>
