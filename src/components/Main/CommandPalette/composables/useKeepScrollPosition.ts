import type { Ref } from 'vue'
import { onBeforeUnmount, watch } from 'vue'

import type { SearchRequest } from '/@/store/app/commandPalette'
import { useCommandPalette } from '/@/store/app/commandPalette'
import type { MessageId } from '/@/types/entity-ids'

import useOnAllRendered from './useOnAllRendered'

const useKeepScrollPosition = (
  ele: Ref<HTMLElement | null>,
  list: Ref<MessageId[]>,
  request: Ref<SearchRequest | undefined>
) => {
  const { currentScrollTop } = useCommandPalette()
  const { didRender, onAllRendered } = useOnAllRendered(list)
  let renderedRequest: SearchRequest | undefined
  watch(ele, element => {
    if (element) renderedRequest = request.value
  })

  // 開くときにマークダウンが描画しおえたらスクロール位置を適用
  onAllRendered(() => {
    if (ele.value && renderedRequest === request.value) {
      ele.value.scrollTop = currentScrollTop.value
    }
  })

  // 閉じるときにスクロール位置を保持
  onBeforeUnmount(() => {
    if (ele.value && renderedRequest === request.value) {
      currentScrollTop.value = ele.value.scrollTop
    }
  })

  return { didRender }
}

export default useKeepScrollPosition
