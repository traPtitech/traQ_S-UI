<template>
  <GroupManager v-if="isLoginCheckDone" />
  <div v-else />
</template>

<script lang="ts" setup>
import GroupManager from '/@/components/GroupManager/GroupManager.vue'

import useRequireLogin from './composables/useRequireLogin'

const { isLoginCheckDone } = useRequireLogin()
</script>
