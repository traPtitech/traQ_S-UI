<template>
  <PrimaryViewHeaderTools
    :notification="notification"
    @click-notification="changeNotification"
    @click-more="emit('clickMore')"
  >
    <template #menu="{ close }">
      <ThreadHeaderToolsMenu
        :show-search="isSearchEnabled"
        :has-edit-permission="hasEditPermission"
        :is-parent-archived="isParentArchived"
        :is-archived="thread?.archived"
        :disable-edit="!canEdit || isSaving"
        @open-notification="runMenuAction(close, openNotificationModal, true)"
        @search="runMenuAction(close, openSearch)"
        @copy-link="runMenuAction(close, copyLink, true)"
        @rename="runMenuAction(close, openNameModal, true)"
        @toggle-archive="runMenuAction(close, toggleArchive, true)"
        @dismiss="close(true)"
      />
    </template>
  </PrimaryViewHeaderTools>
</template>

<script lang="ts" setup>
import { ThreadSubscribeLevel } from '@traptitech/traq'

import { computed } from 'vue'

import PrimaryViewHeaderTools from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderTools.vue'
import useThreadEdit, {
  threadArchiveError,
  threadSaveUnknown
} from '/@/composables/channels/useThreadEdit'
import useThreadSubscriptionState, {
  threadSubscriptionLevels
} from '/@/composables/subscription/useThreadSubscriptionState'
import useCopyText from '/@/composables/toast/useCopyText'
import useChannelPath from '/@/composables/useChannelPath'
import { embeddingOrigin } from '/@/lib/apis'
import { constructChannelPath } from '/@/router'
import { useCommandPalette } from '/@/store/app/commandPalette'
import { useModalStore } from '/@/store/ui/modal'
import { useToastStore } from '/@/store/ui/toast'
import type { ThreadChannelId } from '/@/types/entity-ids'

import ThreadHeaderToolsMenu from './ThreadHeaderToolsMenu.vue'

const props = defineProps<{ channelId: ThreadChannelId }>()
const emit = defineEmits<{
  (e: 'clickMore'): void
}>()

const isSearchEnabled = window.traQConfig.enableSearch ?? false

const { pushModal } = useModalStore()
const { openCommandPalette } = useCommandPalette()
const { copyText } = useCopyText()
const { channelIdToPathString } = useChannelPath()
const { addErrorToast } = useToastStore()
const {
  thread,
  hasEditPermission,
  isParentArchived,
  canEdit,
  isSaving,
  save: saveThread
} = useThreadEdit(() => props.channelId)

const runMenuAction = (
  close: (restoreFocus?: boolean) => void,
  action: () => void | Promise<void>,
  restoreFocus = false
) => {
  close(restoreFocus)
  void action()
}

const openNotificationModal = () => {
  pushModal({
    type: 'notification',
    channelId: props.channelId,
    isThread: true
  })
}

const openSearch = () => {
  openCommandPalette('search', {
    initialInput: `in:#${props.channelId} `,
    resetSearch: true
  })
}

const copyLink = async () => {
  const displayPath = channelIdToPathString(props.channelId, true)
  if (!displayPath) {
    addErrorToast('スレッドリンクをコピーできませんでした')
    return
  }
  const label = displayPath
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\[\]*_`~$<>&|]/g, '\\$&')
  const url = `${embeddingOrigin}${constructChannelPath(props.channelId)}`
  await copyText(`[${label}](${url})`, 'スレッドリンク')
}

const openNameModal = () => {
  if (!canEdit.value || isSaving.value) return
  pushModal({
    type: 'thread-name',
    channelId: props.channelId,
    entryId: crypto.getRandomValues(new Uint32Array(4)).join('-')
  })
}

const toggleArchive = async () => {
  if (!thread.value || !canEdit.value || isSaving.value) return
  try {
    const result = await saveThread({ archived: !thread.value.archived })
    if (result === 'unknown') addErrorToast(threadSaveUnknown)
  } catch {
    addErrorToast(threadArchiveError)
  }
}

const { level, loadState, disabled, save } = useThreadSubscriptionState(
  () => props.channelId
)

const notificationOptions = {
  [ThreadSubscribeLevel.inherit]: {
    iconName: 'notified-or-subscribed',
    tooltip: '継承'
  },
  [ThreadSubscribeLevel.none]: { iconName: 'not-subscribed', tooltip: 'なし' },
  [ThreadSubscribeLevel.subscribed]: {
    iconName: 'subscribed',
    tooltip: '未読管理'
  },
  [ThreadSubscribeLevel.notified]: { iconName: 'notified', tooltip: '通知あり' }
}

const notification = computed(() => {
  const { iconName, tooltip } = notificationOptions[level.value]
  return {
    state: loadState.value === 'ready' ? iconName : undefined,
    iconName,
    tooltip:
      loadState.value === 'loading'
        ? '通知設定を読み込み中'
        : loadState.value === 'error'
          ? '通知設定を取得できませんでした'
          : tooltip,
    disabled: disabled.value
  }
})

const changeNotification = () => {
  const next = threadSubscriptionLevels.indexOf(level.value) + 1
  return save(threadSubscriptionLevels[next] ?? ThreadSubscribeLevel.inherit)
}
</script>
