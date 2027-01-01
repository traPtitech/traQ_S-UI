import type { InjectionKey } from 'vue'

export const postPreparationKey: InjectionKey<{
  hasFailed: (needsStamps: boolean) => boolean
  retry: () => void
}> = Symbol('postPreparation')
