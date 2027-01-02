const errorName = (e: unknown) => (e as { name?: unknown } | null)?.name

/** 頼んだマイクやカメラがないか */
export const isDeviceMissing = (e: unknown) =>
  errorName(e) === 'OverconstrainedError' || errorName(e) === 'NotFoundError'

/** マイクやカメラの使用が許可されていないか */
export const isDeviceDenied = (e: unknown) => errorName(e) === 'NotAllowedError'
