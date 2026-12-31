import type { Ref } from 'vue'
import { onScopeDispose, unref, watch } from 'vue'
import { useRoute } from 'vue-router'

import type { ExternalUrl, FileId, MessageId } from '/@/types/entity-ids'

export type ChangeHeightData = Readonly<{
  id: MessageId
  heightDiff: number
  top: number
  bottom: number
  lastTop: number
  lastBottom: number
}>

const useElementRenderObserver = (
  bodyRef: Ref<HTMLDivElement | null>,
  isEntryMessage: Ref<boolean> | boolean,
  messageId: Ref<string>,
  embeddingsState: Readonly<{
    quoteMessageIds: readonly MessageId[]
    fileIds: readonly FileId[]
    externalUrls: readonly ExternalUrl[]
  }>,
  emit: ((name: 'entryMessageLoaded', relativePos: number) => void) &
    ((name: 'changeHeight', data: ChangeHeightData) => void),
  hasThread?: () => boolean
) => {
  const route = useRoute()

  let lastHeight = 0
  let lastBottom = 0
  let lastTop = 0
  const resizeObserver = new ResizeObserver(entries => {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const entry = entries[0]!
    const { height, bottom, top } = entry.target.getBoundingClientRect()

    emit('changeHeight', {
      id: messageId.value,
      heightDiff: height - lastHeight,
      top,
      bottom,
      lastTop,
      lastBottom
    })

    if (lastHeight === 0 && bodyRef.value && unref(isEntryMessage)) {
      const parentTop =
        bodyRef.value.parentElement?.getBoundingClientRect().top ?? 0
      emit('entryMessageLoaded', top - parentTop)
    }

    lastHeight = height
    lastBottom = bottom
    lastTop = top
  })

  const stop = watch(
    [
      bodyRef,
      () =>
        unref(isEntryMessage) ||
        hasThread?.() ||
        embeddingsState.quoteMessageIds.length > 0 ||
        embeddingsState.fileIds.length > 0 ||
        embeddingsState.externalUrls.length > 0
    ],
    ([body, shouldObserve], [previousBody]) => {
      if (!body || !shouldObserve) return

      // 表示中のメッセージにスレッドが付いたときは、追加分だけスクロールを補正する。
      if (body === previousBody) {
        const rect = body.getBoundingClientRect()
        lastHeight = rect.height
        lastTop = rect.top
        lastBottom = rect.bottom
      }

      resizeObserver.observe(body, { box: 'border-box' })
      stop()
    },
    // 監視前に高さが変わってしまうのを防止するためにsyncを指定する
    { flush: 'sync' }
  )

  onScopeDispose(() => resizeObserver.disconnect())

  watch(
    () => route.path,
    () =>
      // パス変更でunobserve
      // vue-routerのインスタンス再利用対策
      bodyRef.value ? resizeObserver.unobserve(bodyRef.value) : undefined
  )
}

export default useElementRenderObserver
