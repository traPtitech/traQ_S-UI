<template>
  <PrimaryViewHeaderPopupFrame>
    <HeaderToolsMenuItem
      v-if="isMobile"
      :icon-name="isCallingHere ? 'phone' : 'phone-outline'"
      icon-mdi
      :class="$style.qallIcon"
      :label="isCallingHere ? 'Qallから退出' : 'Qallを開始'"
      :disabled="disabled"
      :data-is-active="$boolAttr(isCallingHere)"
      @click="joinQall(props.channelId)"
      @click-item="emit('clickItem')"
    />
    <HeaderToolsMenuItem
      v-if="isChildChannelCreatable"
      icon-name="hash"
      label="子チャンネルを作成"
      @click="openChannelCreateModal"
      @click-item="emit('clickItem')"
    />
    <HeaderToolsMenuItem
      v-if="showNotificationSettingBtn"
      icon-name="notified-or-subscribed"
      label="通知設定"
      @click="openNotificationModal"
      @click-item="emit('clickItem')"
    />
    <template v-if="isMobile">
      <HeaderToolsMenuItem
        v-if="isStarred"
        icon-name="star"
        label="お気に入りから外す"
        @click="unstarChannel"
        @click-item="emit('clickItem')"
      />
      <HeaderToolsMenuItem
        v-else
        icon-name="star-outline"
        label="お気に入りに追加する"
        @click="starChannel"
        @click-item="emit('clickItem')"
      />
    </template>
    <HeaderToolsMenuItem
      v-if="isSearchEnabled"
      icon-name="search"
      icon-mdi
      label="チャンネル内検索"
      @click="openCommandPalette('search', { initialInput: 'in:here ' })"
      @click-item="emit('clickItem')"
    />
    <HeaderToolsMenuItem
      icon-name="link"
      icon-mdi
      label="チャンネルリンクをコピー"
      @click="copyLink"
      @click-item="emit('clickItem')"
    />
    <HeaderToolsMenuItem
      v-if="hasChannelEditPermission"
      icon-name="hash"
      :class="$style.manageChannel"
      label="チャンネル管理"
      @click="openChannelManageModal"
      @click-item="emit('clickItem')"
    />
    <HeaderToolsMenuItem
      icon-name="phone-outline"
      icon-mdi
      label="ウェビナーモードでQallを開始"
      :disabled="!canStartWebinar"
      @click="() => joinQall(props.channelId, true)"
      @click-item="emit('clickItem')"
    />
  </PrimaryViewHeaderPopupFrame>
</template>

<script lang="ts" setup>
import { UserPermission } from '@traptitech/traq'

import { computed } from 'vue'

import PrimaryViewHeaderPopupFrame from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupFrame.vue'
import HeaderToolsMenuItem from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupMenuItem.vue'
import { useQall } from '/@/composables/qall/useQall'
import useResponsive from '/@/composables/useResponsive'
import { useCommandPalette } from '/@/store/app/commandPalette'
import { useMeStore } from '/@/store/domain/me'
import type { ChannelId } from '/@/types/entity-ids'

import useChannelCreateModal from './composables/useChannelCreateModal'
import useChannelManageModal from './composables/useChannelManageModal'
import useCopyChannelLink from './composables/useCopyChannelLink'
import useNotificationModal from './composables/useNotificationModal'
import useStarChannel from './composables/useStarChannel'

const emit = defineEmits<{
  (e: 'clickItem'): void
}>()

const props = withDefaults(
  defineProps<{
    channelId: ChannelId
    isStarred?: boolean
    showNotificationSettingBtn?: boolean
    isArchived?: boolean
  }>(),
  {
    isStarred: false,
    showNotificationSettingBtn: true,
    isArchived: false
  }
)

const { isMobile } = useResponsive()

const { joinQall, callingChannel, rooms } = useQall()
const isCallingHere = computed(() => callingChannel.value === props.channelId)
const disabled = computed(() => !!callingChannel.value && !isCallingHere.value)
// 通話中に選ぶと退出してしまい、始まっている通話に入るとウェビナーにならない
const canStartWebinar = computed(
  () =>
    !callingChannel.value &&
    rooms.value.every(room => room.channel.id !== props.channelId)
)

const { isChildChannelCreatable, openChannelCreateModal } =
  useChannelCreateModal(props)

const { openNotificationModal } = useNotificationModal(props)

const { starChannel, unstarChannel } = useStarChannel(props)

const isSearchEnabled = window.traQConfig.enableSearch ?? false
const { openCommandPalette } = useCommandPalette()

const { copyLink } = useCopyChannelLink(props)

const { detail } = useMeStore()
const hasChannelEditPermission = computed(() =>
  detail.value?.permissions.includes(UserPermission.EditChannel)
)
const { openChannelManageModal } = useChannelManageModal(props)
</script>

<style lang="scss" module>
.qallIcon {
  &[data-is-active] {
    color: $common-ui-qall;
  }
}
.manageChannel {
  color: $theme-accent-error-default;
}
</style>
