<template>
  <div>
    <AccountState :class="$style.section" :state="user.state" />
    <BioText :class="$style.section" :bio="detail?.bio" />
    <HomeChannel :channel-id="detail?.homeChannel" :class="$style.section" />
    <TeamList v-if="!user.bot" :class="$style.section" :user-id="user.id" />
    <AccountList
      :class="$style.section"
      :bot="user.bot"
      :name="user.name"
      :twitter-id="detail?.twitterId"
    />
    <LastOnline
      v-if="onlineUsersAvailable && !onlineUsers.has(user.id) && lastOnline"
      :class="$style.section"
      :last-online="lastOnline"
    />
  </div>
</template>

<script lang="ts" setup>
import type { User, UserDetail } from '@traptitech/traq'

import { computed } from 'vue'

import { compareDateString } from '/@/lib/basic/date'
import { useOnlineUsers } from '/@/store/domain/onlineUsers'

import AccountList from './AccountList.vue'
import AccountState from './AccountState.vue'
import BioText from './BioText.vue'
import HomeChannel from './HomeChannel.vue'
import LastOnline from './LastOnline.vue'
import TeamList from './TeamList.vue'

const props = defineProps<{
  user: User
  detail?: UserDetail
}>()

const {
  onlineUsers,
  available: onlineUsersAvailable,
  lastOnlineAt,
  ensure: ensureOnlineUsers
} = useOnlineUsers()

ensureOnlineUsers().catch(() => undefined)

const lastOnline = computed(() => {
  const eventLastOnline = lastOnlineAt.value.get(props.user.id)
  const serverLastOnline = props.detail?.lastOnline

  if (!eventLastOnline) return serverLastOnline ?? undefined
  if (!serverLastOnline) return eventLastOnline

  return compareDateString(eventLastOnline, serverLastOnline) > 0
    ? eventLastOnline
    : serverLastOnline
})
</script>

<style lang="scss" module>
.section {
  margin: 16px 0;
  &:first-child {
    margin-top: 0;
  }
  &:last-child {
    margin-bottom: 0;
  }
}
</style>
