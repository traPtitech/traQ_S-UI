<template>
  <div
    :class="$style.container"
    :style="{ '--channel-indent': `${props.depth * 12}px` }"
    :data-is-selected="$boolAttr(isSelected)"
    :data-is-inactive="$boolAttr(!channel.active)"
  >
    <!-- チャンネル表示本体 -->
    <div
      :class="$style.channelContainer"
      :data-is-topic-shown="$boolAttr(showTopic)"
    >
      <ChannelElementIcon
        :class="$style.channelIcon"
        :has-child="hasChildren"
        :is-selected="isSelected"
        :is-opened="isOpened"
        :has-notification="notificationState.hasNotification"
        :has-notification-on-child="notificationState.hasNotificationOnChild"
        :is-inactive="!channel.active"
        :icon-name="iconName"
        :is-icon-mdi="isIconMdi"
        :icon-size="iconSize"
        @click.stop="onClickIcon"
        @mouseenter="onIconHovered"
        @mouseleave="onIconHoveredLeave"
      />
      <router-link
        v-slot="{ href, navigate }"
        custom
        :to="channelIdToLink(props.channel.id) ?? ''"
      >
        <a
          :class="$style.channel"
          :href="href"
          :aria-current="isSelected && 'page'"
          :aria-expanded="hasChildren ? isOpened : undefined"
          :data-is-inactive="$boolAttr(!channel.active)"
          :aria-label="
            showShortenedPath ? pathTooltip : (pathToShow ?? undefined)
          "
          draggable="false"
          @click="navigate"
          @mouseenter="onMouseEnter"
          @mouseleave="onMouseLeave"
          @focus="onFocus"
          @blur="onBlur"
        >
          <ChannelElementName
            :channel="channel"
            :show-shortened-path="showShortenedPath"
            :is-selected="isSelected"
          />
          <UnreadBadge
            :is-noticeable="notificationState.isNoticeable"
            :unread-count="notificationState.unreadCount"
          />
        </a>
      </router-link>
    </div>

    <div v-if="showTopic" :class="$style.topic">
      <ChannelElementTopic :channel-id="channel.id" />
    </div>

    <!-- チャンネルの背景 -->
    <div
      v-if="isSelected || isChannelBgHovered || isFocused"
      :class="$style.selectedBg"
      :data-is-hovered="$boolAttr(isChannelBgHovered)"
      :data-is-focused="$boolAttr(isFocused)"
    />
  </div>
</template>

<script lang="ts" setup>
import { ChannelSubscribeLevel } from '@traptitech/traq'

import { computed, toRef } from 'vue'

import { usePath } from '/@/components/Main/NavigationBar/ChannelList/composables/usePath'
import UnreadBadge from '/@/components/UI/UnreadBadge.vue'
import useFocus from '/@/composables/dom/useFocus'
import useHover from '/@/composables/dom/useHover'
import useChannelPath from '/@/composables/useChannelPath'
import { useOpenLink } from '/@/composables/useOpenLink'
import type { ChannelTreeNode } from '/@/lib/channelTree'
import { LEFT_CLICK_BUTTON } from '/@/lib/dom/event'
import { useThreadsStore } from '/@/store/entities/threads'
import { useMainViewStore } from '/@/store/ui/mainView'
import type { ChannelId } from '/@/types/entity-ids'

import useNotificationState from '../composables/useNotificationState'
import ChannelElementIcon from './ChannelElementIcon.vue'
import ChannelElementName from './ChannelElementName.vue'
import ChannelElementTopic from './ChannelElementTopic.vue'

interface ChannelElementProps {
  channel: ChannelTreeNode
  depth?: number
  isOpened?: boolean
  showShortenedPath?: boolean
  showTopic?: boolean
  showStar?: boolean
  showNotified?: boolean
}

const props = withDefaults(defineProps<ChannelElementProps>(), {
  depth: 0,
  isOpened: false,
  showShortenedPath: false,
  showTopic: false
})

const emit = defineEmits<{
  (e: 'clickHash', channelId: ChannelId): void
}>()

const { primaryView } = useMainViewStore()
const { threadsMap } = useThreadsStore()
const isThread = computed(() => threadsMap.value.has(props.channel.id))

const hasChildren = computed(() => props.channel.children.length > 0)
const isSelected = computed(
  () =>
    (primaryView.value.type === 'channel' ||
      primaryView.value.type === 'thread') &&
    props.channel.id === primaryView.value.channelId
)

const onClickIcon = (e: KeyboardEvent | MouseEvent) => {
  if (
    e instanceof MouseEvent &&
    (!hasChildren.value || e.button !== LEFT_CLICK_BUTTON)
  ) {
    openChannel(e)
    return
  }
  emit('clickHash', props.channel.id)
}

const { openLink } = useOpenLink()
const { channelIdToLink } = useChannelPath()
const openChannel = (event: MouseEvent) => {
  openLink(event, channelIdToLink(props.channel.id) as string)
}

const { pathToShow, pathTooltip } = usePath(props)

const notificationState = useNotificationState(toRef(props, 'channel'))

const { isHovered, onMouseEnter, onMouseLeave } = useHover()
const { isFocused, onFocus, onBlur } = useFocus()
const {
  isHovered: isIconHovered,
  onMouseEnter: onIconMouseEnter,
  onMouseLeave: onIconMouseLeave
} = useHover()
const onIconHovered = () => {
  onIconMouseEnter()
  onMouseEnter()
}
const onIconHoveredLeave = () => {
  onIconMouseLeave()
  onMouseLeave()
}
const isChannelBgHovered = computed(
  () => isHovered.value && !(hasChildren.value && isIconHovered.value)
)

const iconName = computed(() => {
  if (isThread.value) return 'message-text-outline'
  if (
    props.showNotified &&
    notificationState.subscriptionLevel === ChannelSubscribeLevel.notified
  ) {
    return 'notified'
  }
  if (props.showStar && notificationState.isStarred) {
    return 'star-outline'
  }
  if (props.channel.archived) {
    return 'archive'
  }
  return 'hash'
})
const isIconMdi = computed(() => isThread.value || props.channel.archived)
const iconSize = computed(() => (iconName.value === 'archive' ? 17 : undefined))
</script>

<style lang="scss" module>
$elementHeight: 36px;
$bgHeight: 36px;
$bgLeftShift: 8px;

.container {
  @include color-ui-primary;
  display: block;
  user-select: none;
  position: relative;
  contain: layout;
  &[data-is-inactive] {
    @include color-ui-secondary;
  }
  &[data-is-selected] {
    @include color-accent-primary;
  }
}
.channelContainer {
  position: relative;
  display: flex;
  height: $elementHeight;
  padding-left: calc(24px + var(--channel-indent));
  padding-right: var(--channel-row-end);
  margin-left: $bgLeftShift;
  z-index: 0;
  &[data-is-inactive] {
    @include color-ui-secondary;
  }
  &[aria-current='page'] {
    @include color-accent-primary;
  }
}
.channel {
  display: flex;
  align-items: center;
  margin-left: $bgLeftShift;
  width: calc(100% - $bgLeftShift);
}
.channelIcon {
  flex-shrink: 0;
  cursor: pointer;
  position: absolute;
  left: var(--channel-indent);
  top: 50%;
  transform: translateY(-50%);
}

.selectedBg {
  position: absolute;
  height: $bgHeight;
  left: var(--channel-indent);
  top: 0;
  right: -$bgLeftShift;
  z-index: 0;
  border-top-left-radius: 100vw;
  border-bottom-left-radius: 100vw;
  opacity: 0.1;
  pointer-events: none;

  display: none;
  .container[data-is-selected] > & {
    @include background-accent-primary;
    display: block;
  }
  &[data-is-hovered],
  &[data-is-focused] {
    display: block;
    background: $theme-ui-primary-background;
  }
}
.topic {
  padding-left: $bgLeftShift;
}
</style>
