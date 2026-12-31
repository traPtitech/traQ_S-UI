import {
  type ComponentPublicInstance,
  nextTick,
  onBeforeUnmount,
  useTemplateRef
} from 'vue'

import { useMainViewStore } from '/@/store/ui/mainView'
import { useModalStore } from '/@/store/ui/modal'
import type { ChannelId } from '/@/types/entity-ids'

const useRestoreChannelFocus = (channelId: ChannelId, isThread: boolean) => {
  const { primaryView } = useMainViewStore()
  const { currentState } = useModalStore()
  const opener = document.activeElement
  const frame = useTemplateRef<ComponentPublicInstance>('modalFrame')
  onBeforeUnmount(() => {
    const element: unknown = frame.value?.$el
    void nextTick(() => {
      const view = primaryView.value
      if (
        !currentState.value &&
        view.type === (isThread ? 'thread' : 'channel') &&
        view.channelId === channelId &&
        opener instanceof HTMLElement &&
        opener.isConnected &&
        (document.activeElement === document.body ||
          (element instanceof HTMLElement &&
            element.contains(document.activeElement)))
      )
        opener.focus()
    })
  })
}

export default useRestoreChannelFocus
