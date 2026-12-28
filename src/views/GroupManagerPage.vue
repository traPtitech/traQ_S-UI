<template>
  <GroupManager v-if="isLoginCheckDone" />
  <div v-else />
</template>

<script lang="ts" setup>
import GroupManager from '/@/components/GroupManager/GroupManager.vue'

import useLoginCheck from './composables/useLoginCheck'

const { isLoginCheckDone } = useLoginCheck()
</script>
