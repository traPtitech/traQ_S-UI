<template>
  <section>
    <NewStamp />
    <StampManagement />
  </section>
</template>

<script lang="ts" setup>
import NewStamp from '/@/components/Settings/StampTab/NewStamp.vue'
import StampManagement from '/@/components/Settings/StampTab/StampManagement.vue'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

const { ensureStamps } = useStampsStore()
ensureStamps()
// 所有者変更に必要
const { ensureUsers } = useUsersStore()
ensureUsers()
</script>
