import { type Ref, computed, shallowRef, watch } from 'vue'

import type { MessageId } from '/@/types/entity-ids'

const MIN_MESSAGE_HEIGHT = 60

export const useInitialPage = (
  root: Ref<HTMLElement | null>,
  props: { messageIds: readonly MessageId[]; stageLatest?: boolean }
) => {
  const remaining = shallowRef(0)
  let batchSize = 0

  if (props.stageLatest) {
    watch(
      [root, () => props.messageIds],
      ([el, ids]) => {
        // 再訪時はマウント前にキャッシュから最新ページが届く。
        if (!el) {
          remaining.value = ids.length
          return
        }

        // 新着や削除で表示中の行が範囲外に押し出されないよう、初回だけ分割する。
        if (!ids.length || batchSize) {
          remaining.value = 0
          return
        }

        batchSize =
          Math.ceil(
            (el.clientHeight || window.innerHeight) / MIN_MESSAGE_HEIGHT
          ) + 2

        remaining.value = Math.max(0, ids.length - batchSize)
      },
      { immediate: true }
    )
  }

  const renderedIds = computed(() =>
    remaining.value ? props.messageIds.slice(remaining.value) : props.messageIds
  )

  const renderOlder = () => {
    remaining.value = Math.max(0, remaining.value - batchSize)
  }

  return { renderedIds, remaining, renderOlder }
}
