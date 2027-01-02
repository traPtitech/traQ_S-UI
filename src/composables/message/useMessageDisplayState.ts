import { type InjectionKey, type Ref, computed, inject, provide } from 'vue'

import type { RenderedMessage } from '/@/lib/markdown/renderMessage'

interface MessageDisplayState {
  expandedCodeBlocks: Set<number>
  quotes?: DisplayStates
}

type DisplayStates = WeakMap<RenderedMessage, MessageDisplayState>
const displayStates: InjectionKey<() => DisplayStates | undefined> = Symbol(
  'messageDisplayStates'
)

export const provideMessageDisplayStates = () => {
  const states: DisplayStates = new WeakMap()
  provide(displayStates, () => states)
}

export const useMessageDisplayState = (
  message: Ref<RenderedMessage | undefined>
) => {
  const getStates = inject(displayStates, undefined)
  const state = computed(() => {
    const rendered = message.value
    if (!rendered) return

    const states = getStates?.()
    if (!states) return

    const cached = states.get(rendered)
    if (cached) return cached

    const created: MessageDisplayState = { expandedCodeBlocks: new Set() }
    states.set(rendered, created)

    return created
  })

  // 同じ投稿でも、本文と各引用先で独立して開閉できるようにする。
  provide(displayStates, () => {
    const parent = state.value
    if (!parent) return
    return (parent.quotes ??= new WeakMap())
  })

  return () => state.value?.expandedCodeBlocks
}
