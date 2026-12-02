import { toRaw } from 'vue'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toString = (x: any) => Object.prototype.toString.call(x)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isPlainObject(x: unknown): x is Record<any, any> {
  return toString(x) === '[object Object]'
}

// Storage may write asynchronously while the original reactive state changes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const toRawDeep = (value: any, map = new WeakMap()) => {
  const raw = toRaw(value)
  if (map.has(raw)) {
    return map.get(raw)
  }

  if (!Array.isArray(raw) && !isPlainObject(raw) && !(raw instanceof Map)) {
    return raw
  }

  if (Array.isArray(raw)) {
    const snapshot = new Array(raw.length)
    map.set(raw, snapshot)
    raw.forEach((item, index) => {
      snapshot[index] = toRawDeep(item, map)
    })
    return snapshot
  }

  if (raw instanceof Map) {
    const snapshot = new Map()
    map.set(raw, snapshot)
    raw.forEach((item, key) =>
      snapshot.set(toRawDeep(key, map), toRawDeep(item, map))
    )
    return snapshot
  }

  const snapshot = { ...raw }
  map.set(raw, snapshot)
  for (const key of Object.keys(snapshot)) {
    snapshot[key] = toRawDeep(snapshot[key], map)
  }
  return snapshot
}
