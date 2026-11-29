<template>
  <div
    v-if="show"
    ref="containerEle"
    :class="$style.container"
    :data-is-mobile="$boolAttr(isMobile)"
  >
    <transition v-if="!isMinimum" name="quick-reaction">
      <div v-if="showQuickReaction || !isMobile" :class="$style.quickReaction">
        <AStamp
          v-for="stamp in topStamps"
          :key="stamp"
          :stamp-id="stamp"
          :size="28"
          :class="$style.stampListItem"
          @click="addStamp(stamp)"
        />
        <span :class="$style.line" />
      </div>
    </transition>
    <div
      :class="$style.tools"
      :data-hide-left-border="
        $boolAttr((showQuickReaction || !isMobile) && !isMinimum)
      "
    >
      <template v-if="!isMinimum && isMobile">
        <AIcon
          v-if="showQuickReaction"
          mdi
          name="chevron-right"
          :size="28"
          :class="$style.icon"
          @click="toggleQuickReaction"
        />
        <AIcon
          v-else
          mdi
          name="chevron-left"
          :size="28"
          :class="$style.icon"
          @click="toggleQuickReaction"
        />
      </template>
      <AIcon
        v-if="showThreadButton"
        mdi
        name="reply-all"
        :size="28"
        :class="$style.icon"
        @click="openThreadDraft"
      />
      <AIcon
        v-if="!isMinimum"
        mdi
        name="emoticon-outline"
        :size="28"
        :class="$style.icon"
        @click="toggleStampPicker"
      />
      <AIcon
        v-if="isMine"
        mdi
        name="pencil"
        :size="28"
        :class="$style.icon"
        @click="editMessage"
      />
      <AIcon
        mdi
        name="link"
        :size="28"
        :class="$style.icon"
        @click="copyLink"
      />
      <AIcon
        :class="$style.icon"
        :size="28"
        mdi
        name="dots-horizontal"
        @click="onDotsClick"
      />
    </div>
    <MessageContextMenu
      v-if="contextMenuPosition"
      :position="contextMenuPosition"
      :message-id="messageId"
      :is-minimum="isMinimum"
      @close="closeContextMenu"
    />
  </div>
</template>

<script lang="ts" setup>
import type { Stamp } from '@traptitech/traq'

import { computed, ref, toRef, watch } from 'vue'
import { useRouter } from 'vue-router'

import AIcon from '/@/components/UI/AIcon.vue'
import AStamp from '/@/components/UI/AStamp.vue'
import useCopyLink from '/@/composables/contextMenu/useCopyLink'
import useChannelPath from '/@/composables/useChannelPath'
import useContextMenu from '/@/composables/useContextMenu'
import useResponsive from '/@/composables/useResponsive'
import useToggle from '/@/composables/utils/useToggle'
import { isDefined } from '/@/lib/basic/array'
import { useStampUpdater } from '/@/lib/updater/stamp'
import { useMeStore } from '/@/store/domain/me'
import { useTopStampIds } from '/@/store/domain/stampRecommendations'
import { useMessagesStore } from '/@/store/entities/messages'
import { useStampsStore } from '/@/store/entities/stamps'
import { useMessageEditingStateStore } from '/@/store/ui/messageEditingStateStore'
import { useStampPickerInvoker } from '/@/store/ui/stampPicker'
import type { MessageId, StampId } from '/@/types/entity-ids'

import MessageContextMenu from './MessageContextMenu.vue'

const props = withDefaults(
  defineProps<{
    messageId: MessageId
    isMinimum?: boolean
    show?: boolean
    showThreadButton?: boolean
  }>(),
  {
    isMinimum: false,
    show: false,
    showThreadButton: false
  }
)

const isActive = defineModel<boolean>('isActive', { default: false })

const { topStampIds } = useTopStampIds()
const { addStampOptimistically } = useStampUpdater()
const { initialRecentStamps } = useStampsStore()

const pushInitialRecentStampsIfNeeded = (
  initialRecentStamps: Stamp[],
  recents: StampId[]
) => {
  if (recents.length >= 3) return

  const initials = initialRecentStamps.map(stamp => stamp.id)
  for (const s of initials) {
    if (recents.length >= 3) return
    if (recents.includes(s)) return

    recents.push(s)
  }
}

const topStamps = computed(() => {
  const tops = topStampIds.value.slice(0, 3)
  pushInitialRecentStampsIfNeeded(initialRecentStamps.value, tops)
  return tops
})
const addStamp = async (stampId: StampId) =>
  addStampOptimistically(props.messageId, stampId)

const containerEle = ref<HTMLDivElement>()
const { isThisOpen: isStampPickerOpen, toggleStampPicker } =
  useStampPickerInvoker(
    async stampData => addStampOptimistically(props.messageId, stampData.id),
    containerEle,
    false
  )

const { messagesMap } = useMessagesStore()

const router = useRouter()
const { channelIdToLink } = useChannelPath()
const openThreadDraft = () => {
  const message = messagesMap.value.get(props.messageId)
  if (!message || message.threadId) return
  const path = channelIdToLink(message.channelId)
  if (!path) return

  const { query, hash } = router.currentRoute.value
  void router.push({
    path,
    query: { ...query, 'parent-message-id': props.messageId },
    hash
  })
}

const { myId } = useMeStore()
const isMine = computed(
  () => messagesMap.value.get(props.messageId)?.userId === myId.value
)

const { editingMessageId } = useMessageEditingStateStore()
const editMessage = () => {
  editingMessageId.value = props.messageId
}

const { copyLink } = useCopyLink(toRef(props, 'messageId'))

const {
  position: contextMenuPosition,
  open: openContextMenu,
  close: closeContextMenu
} = useContextMenu()

const onDotsClick = (e: MouseEvent) => {
  openContextMenu({
    x: e.pageX,
    y: e.pageY
  })
}

watch(
  () => isStampPickerOpen.value || isDefined(contextMenuPosition.value),
  value => {
    isActive.value = value
  },
  { immediate: true }
)

const { isMobile } = useResponsive()

const { value: showQuickReaction, toggle: toggleQuickReaction } = useToggle(
  !isMobile.value
)
</script>

<script lang="ts">
export const useMessageToolsHover = () => {
  const isHovered = ref(false)

  const onPointerEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    isHovered.value = true
  }
  const onClick = () => {
    isHovered.value = true
  }
  const onMouseLeave = () => {
    isHovered.value = false
  }
  const onClickOutside = () => {
    isHovered.value = false
  }

  return {
    isHovered,
    onPointerEnter,
    onClick,
    onMouseLeave,
    onClickOutside
  }
}
</script>

<style lang="scss" module>
.container {
  @include color-ui-tertiary;
  @include background-primary;
  display: flex;
  border-radius: 4px;
  contain: content;
  &:not([data-is-mobile]) {
    box-shadow: 0 1px 3px 0;
  }
}

.quickReaction {
  display: flex;
  flex-direction: row;
  align-items: center;

  border: solid 2px $theme-ui-tertiary-default;
  border-radius: 4px;
  border-right: none;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.tools {
  display: flex;
  flex-direction: row;
  align-items: center;

  border: solid 2px $theme-ui-tertiary-default;
  border-radius: 4px;
  &[data-hide-left-border] {
    border-left: none;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
}

.line {
  border-left: solid 2px;
  height: 20px;
  margin: 0 4px;
}

.icon {
  display: block;
  padding: 4px;
  cursor: pointer;
  &:hover {
    @include background-secondary;
  }
}

.stampListItem {
  padding: 4px;
  cursor: pointer;
  user-select: none;
  &:hover {
    @include background-secondary;
  }
}
</style>
