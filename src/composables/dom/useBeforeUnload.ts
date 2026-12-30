import { type MaybeRefOrGetter, toValue } from 'vue'

import { useEventListener } from '@vueuse/core'

export const useBeforeUnload = (
  isEnabled: MaybeRefOrGetter<boolean>,
  onBeforeUnload?: (event: BeforeUnloadEvent) => void
) => {
  useEventListener('beforeunload', (event: BeforeUnloadEvent) => {
    if (!toValue(isEnabled)) return
    onBeforeUnload?.(event)
    // カスタムメッセージは現在のブラウザでは表示されないため、
    // preventDefault() で確認ダイアログを表示する
    event.preventDefault()
  })
}
