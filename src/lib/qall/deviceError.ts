/** 頼んだマイクやカメラがないか */
export const isDeviceMissing = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name
  return name === 'OverconstrainedError' || name === 'NotFoundError'
}
