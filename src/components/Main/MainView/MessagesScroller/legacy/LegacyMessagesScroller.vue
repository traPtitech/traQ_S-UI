<template>
  <div
    ref="rootRef"
    data-testid="legacy-messages-scroll"
    :class="$style.root"
    @scroll.passive="
      () => {
        onScroll()
        handleScroll()
        emit('scrollPassive')
      }
    "
  >
    <div
      v-if="stampsAvailable"
      ref="viewportRef"
      :class="$style.viewport"
      data-testid="channel-viewport"
    >
      <MessagesScrollerSeparator
        v-if="isReachedEnd && !messageIds.length"
        title="これ以上メッセージはありません"
        :class="$style.noMoreSeparator"
      />
      <div
        v-for="(messageId, index) in messageIds"
        :key="messageId"
        :data-message-id="messageId"
        :class="$style.row"
      >
        <MessagesScrollerSeparator
          v-if="index === 0 && isReachedEnd"
          title="これ以上メッセージはありません"
          :class="$style.noMoreSeparator"
        />
        <slot :index="index" :message-id="messageId" />
      </div>
    </div>
    <div :class="$style.bottomSpacer" />
  </div>
</template>

<script lang="ts">
import type { ComponentPublicInstance, Ref } from 'vue'
import { computed, nextTick, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'

import {
  useEventListener,
  useMutationObserver,
  useThrottleFn
} from '@vueuse/core'

import { isMessageScrollerRoute } from '/@/router'
import { useStampsStore } from '/@/store/entities/stamps'
import { useMainViewStore } from '/@/store/ui/mainView'
import type { MessageId } from '/@/types/entity-ids'

import type { LoadingDirection } from '../composables/useMessagesFetcher'
import { useNativeMessageScroll } from '../composables/useNativeMessageScroll'

export interface MessageScrollerInstance extends ComponentPublicInstance {
  $el: HTMLDivElement
  scrollToLatest(): void
}

const LOAD_MORE_THRESHOLD = 10

/** 設定などから戻ってきた際のスクロール位置リストア */
const useScrollRestoration = (
  rootRef: Ref<HTMLElement | null>,
  state: { scrollTop: number }
) => {
  const { lastScrollPosition } = useMainViewStore()
  const route = useRoute()
  watch(
    () => route.name,
    async (to, from) => {
      if (isMessageScrollerRoute(from)) {
        lastScrollPosition.value = state.scrollTop
      }

      if (isMessageScrollerRoute(to)) {
        state.scrollTop = lastScrollPosition.value
        await nextTick()
        rootRef.value?.scrollTo({ top: state.scrollTop })
        lastScrollPosition.value = 0
      }
    }
  )
}
</script>

<script lang="ts" setup>
import MessagesScrollerSeparator from '../MessagesScrollerSeparator.vue'

const props = withDefaults(
  defineProps<{
    messageIds: MessageId[]
    isReachedEnd: boolean
    isReachedLatest: boolean
    isLoading?: boolean
    entryMessageId?: MessageId
    lastLoadingDirection: LoadingDirection
  }>(),
  {
    isLoading: false
  }
)

const emit = defineEmits<{
  (e: 'requestLoadFormer'): void
  (e: 'requestLoadLatter'): void
  (e: 'scrollPassive'): void
  (e: 'latestVisible', id: MessageId | undefined): void
}>()

const { lastScrollPosition } = useMainViewStore()

// メッセージスタンプ表示時にスタンプが存在していないと
// 場所が確保されないくてずれてしまうので、取得完了を待つ
const { available: stampsAvailable } = useStampsStore()

const rootRef = shallowRef<HTMLElement | null>(null)
const viewportRef = shallowRef<HTMLElement | null>(null)
const state = { scrollTop: lastScrollPosition.value }

// 新着や削除で配列が直接更新されても変更前の並びと比較できるようにコピー
const renderedIds = computed(() =>
  stampsAvailable.value ? [...props.messageIds] : []
)

const updateLatestVisible = () => {
  const visible = active.value && props.isReachedLatest && isLastRowVisible()
  emit('latestVisible', visible ? renderedIds.value.at(-1) : undefined)
}

const { active, onScroll, preservePosition, scrollToLatest, isLastRowVisible } =
  useNativeMessageScroll(
    rootRef,
    viewportRef,
    renderedIds,
    {
      get entryMessageId() {
        return props.entryMessageId
      },
      get hasNewer() {
        return !props.isReachedLatest
      }
    },
    updateLatestVisible
  )

watch(
  () => props.messageIds,
  () => {
    if (props.lastLoadingDirection === 'former') {
      preservePosition('message')
    } else if (props.lastLoadingDirection === 'latter') {
      // 先に届いた新着の手前に補完した未読を飛ばさないよう位置を維持
      preservePosition('offset')
    }
  }
)

watch(
  [() => props.messageIds, stampsAvailable],
  () => {
    if (renderedIds.value.length && props.lastLoadingDirection === 'latest') {
      scrollToLatest()
    }
  },
  { flush: 'post' }
)

watch(() => props.isReachedLatest, updateLatestVisible, { flush: 'post' })
useMutationObserver(viewportRef, updateLatestVisible, {
  attributes: true,
  attributeFilter: ['aria-busy'],
  subtree: true
})

const requestLoadMessages = () => {
  if (!rootRef.value) return
  const { clientHeight, scrollHeight, scrollTop } = rootRef.value
  state.scrollTop = scrollTop

  if (props.isLoading) return
  if (state.scrollTop < LOAD_MORE_THRESHOLD && !props.isReachedEnd) {
    emit('requestLoadFormer')
  }
  if (
    scrollHeight - state.scrollTop - clientHeight < LOAD_MORE_THRESHOLD &&
    !props.isReachedLatest
  ) {
    emit('requestLoadLatter')
  }
}

const handleScroll = useThrottleFn(requestLoadMessages, 17)

const visibilitychangeListener = () => {
  if (document.visibilityState === 'visible') {
    requestLoadMessages()
  }
}

useEventListener(document, 'visibilitychange', visibilitychangeListener)

useScrollRestoration(rootRef, state)

defineExpose({ scrollToLatest })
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
  display: flex;
  flex-direction: column;
}

.bottomSpacer {
  width: 100%;
  height: 12px;
}

.noMoreSeparator {
  @include color-ui-secondary;
}
</style>
