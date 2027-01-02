import { isObjectAndHasKey } from '/@/lib/basic/object'

export const isPromiseLike = (x: unknown): x is PromiseLike<unknown> => {
  if (!isObjectAndHasKey(x, 'then')) return false
  return typeof x.then === 'function'
}
