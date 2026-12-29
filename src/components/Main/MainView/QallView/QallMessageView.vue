<script lang="ts" setup>
import { ref } from 'vue'

import IconButton from '/@/components/UI/IconButton.vue'
import type { ChannelId, UserId } from '/@/types/entity-ids'

import MessageInput from '../MessageInput/MessageInput.vue'
import ChannelMessages from '../MessagesScroller/ChannelMessages.vue'

defineProps<{
  channelId: ChannelId
  typingUsers: UserId[]
}>()

const isMessageShow = ref(false)
</script>

<template>
  <div
    :class="$style.container"
    :data-is-not-messages-show="$boolAttr(!isMessageShow)"
  >
    <div :class="$style.mainViewContainer">
      <div
        :class="$style.messageContainer"
        :data-is-not-messages-show="$boolAttr(!isMessageShow)"
      >
        <transition name="fade-bottom" mode="out-in">
          <div
            v-if="isMessageShow"
            :class="$style.messageContainerBackgroundContainer"
          >
            <div :class="$style.messageContainerBackground" />

            <ChannelMessages :key="channelId" :channel-id="channelId" compact />
          </div>
        </transition>
        <IconButton
          :icon-name="`chevron-double-${isMessageShow ? 'down' : 'up'}`"
          :title="isMessageShow ? 'メッセージを隠す' : 'メッセージを表示'"
          icon-mdi
          :class="$style.toggleButton"
          @click="isMessageShow = !isMessageShow"
        />
      </div>
      <slot name="default" />
    </div>
    <MessageInput
      :channel-id="channelId"
      :typing-users="typingUsers"
      :show-to-new-message-button="false"
      force-mobile-style
    />
  </div>
</template>

<style lang="scss" module>
.container {
  display: flex;
  height: 100%;
  width: 100%;
  flex-direction: column;
}

.mainViewContainer {
  flex-grow: 1;
  min-height: 0;
  position: relative;
}

.messageContainer {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 33%;
  min-width: min(25rem, 100%);
  height: 100%;

  display: flex;
  flex: 1 1;
  flex-direction: column;
  justify-content: end;
  &[data-is-not-messages-show] {
    pointer-events: none;
  }
  z-index: 400;
}

.messageContainerBackgroundContainer {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 100%;
  height: 100%;
}

.messageContainerBackground {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 100%;
  height: 100%;
  opacity: 0.7;
  backdrop-filter: blur(100px);

  @include background-primary;
}

.toggleButton {
  @include color-ui-secondary;
  @include background-primary;
  pointer-events: all;
  padding: 0.5rem;
  border-radius: 2rem;
  position: absolute;
  bottom: 1rem;
  right: 1rem;
}
</style>
