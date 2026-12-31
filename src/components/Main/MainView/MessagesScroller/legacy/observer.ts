import type { InjectionKey } from 'vue'

export const legacyMessageObserverKey: InjectionKey<boolean> = Symbol(
  'legacyMessageObserver'
)
