<template>
  <div
    ref="rootRef"
    :class="$style.root"
    @scroll.passive="
      () => {
        recordScroll()
        handleScroll()
        emit('scrollPassive')
      }
    "
  >
    <div
      v-if="stampsMapFetched"
      ref="viewportRef"
      :class="$style.viewport"
      data-testid="channel-viewport"
    >
      <MessagesScrollerSeparator
        v-if="isReachedEnd"
        title="これ以上メッセージはありません"
        :class="$style.noMoreSeparator"
      />
      <div
        v-for="messageId in messageIds"
        :key="messageId"
        :class="$style.row"
        :data-row-id="messageId"
      >
        <slot :message-id="messageId" />
      </div>
    </div>
    <div :class="$style.bottomSpacer" />
  </div>
</template>

<script lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { nextTick, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useEventListener } from '@vueuse/core'
import { throttle } from 'throttle-debounce'

import { isMessageScrollerRoute } from '/@/router'
import { useStampsStore } from '/@/store/entities/stamps'
import { useMainViewStore } from '/@/store/ui/mainView'

import useMessageScrollAnchor from './composables/useMessageScrollAnchor'
import type { MessageScrollerProps } from './messageScrollerProps'

export interface MessageScrollerInstance extends ComponentPublicInstance {
  $el: HTMLDivElement
}

const LOAD_MORE_THRESHOLD = 10

/** 設定などから戻ってきた際のスクロール位置リストア */
const useScrollRestoration = (position: {
  scrollTop: number
  restore: (top: number) => void
}) => {
  const { lastScrollPosition } = useMainViewStore()
  const route = useRoute()
  watch(
    () => route.name,
    async (to, from) => {
      // A different timeline initializes its own entry or latest position.
      if (isMessageScrollerRoute(from) && isMessageScrollerRoute(to)) return
      if (isMessageScrollerRoute(from)) {
        lastScrollPosition.value = position.scrollTop
      }

      if (isMessageScrollerRoute(to)) {
        const top = lastScrollPosition.value
        await nextTick()
        position.restore(top)
        lastScrollPosition.value = 0
      }
    }
  )
}
</script>

<script lang="ts" setup>
import MessagesScrollerSeparator from './MessagesScrollerSeparator.vue'

const props = withDefaults(defineProps<MessageScrollerProps>(), {
  isLoading: false
})

const emit = defineEmits<{
  (e: 'requestLoadFormer'): void
  (e: 'requestLoadLatter'): void
  (e: 'resetIsReachedLatest'): void
  (e: 'scrollPassive'): void
}>()

const { lastScrollPosition } = useMainViewStore()

// メッセージスタンプ表示時にスタンプが存在していないと
// 場所が確保されないくてずれてしまうので、取得完了を待つ
const { stampsMapFetched } = useStampsStore()

const rootRef = shallowRef<HTMLElement | null>(null)
const viewportRef = shallowRef<HTMLElement | null>(null)
const position = useMessageScrollAnchor(
  rootRef,
  viewportRef,
  props,
  lastScrollPosition.value
)
const { recordScroll } = position

const requestLoadMessages = () => {
  if (!rootRef.value) return
  const { clientHeight, scrollHeight, scrollTop } = rootRef.value

  if (props.isLoading) return
  if (scrollTop < LOAD_MORE_THRESHOLD && !props.isReachedEnd) {
    emit('requestLoadFormer')
  }
  if (
    scrollHeight - scrollTop - clientHeight < LOAD_MORE_THRESHOLD &&
    !props.isReachedLatest
  ) {
    emit('requestLoadLatter')
  }
}

const handleScroll = throttle(17, requestLoadMessages)

const visibilitychangeListener = () => {
  if (document.visibilityState === 'visible') {
    requestLoadMessages()
  }
  emit('resetIsReachedLatest')
}

useEventListener(document, 'visibilitychange', visibilitychangeListener)

useScrollRestoration(position)
</script>

<style lang="scss" module>
.root {
  height: 100%;
  overflow-y: auto;
  overscroll-behavior-y: none;
  scrollbar-gutter: stable;
  padding: 12px 0;
  backface-visibility: hidden;
  contain: var(--contain-strict);
  // overflow-anchorはデフォルトでautoだが、Safariが対応していないので、
  // 手動で調節しているため明示的に無効化する
  overflow-anchor: none;
  // iOSで無限にロードが走るのを防止する
  -webkit-overflow-scrolling: auto;
}

.viewport {
  display: flex;
  flex-flow: column;
  // NOTE: bottomSpacer 分だけ除く
  min-height: calc(100% - 12px);
}

.row {
  display: flow-root;
  flex: none;
}

.bottomSpacer {
  width: 100%;
  height: 12px;
}

.noMoreSeparator {
  @include color-ui-secondary;
}
</style>
