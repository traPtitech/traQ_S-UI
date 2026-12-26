export const userIdFromIdentity = (identity: string) => identity.slice(0, -37)

export const isSoundboardIdentity = (identity: string) =>
  identity.startsWith('soundboard-')

/** 同じ人の端末のうち何番目か。番号はIdentityの順に1から振る */
export type DevicePosition = { number: number; count: number }

/** Identityごとの、同じ人の端末の中での番号と台数 */
export const getDevicePositions = (identities: readonly string[]) => {
  const byUser = new Map<string, string[]>()
  for (const identity of [...new Set(identities)].toSorted()) {
    const userId = userIdFromIdentity(identity)
    byUser.set(userId, [...(byUser.get(userId) ?? []), identity])
  }
  const positions = new Map<string, DevicePosition>()
  for (const devices of byUser.values()) {
    devices.forEach((identity, i) =>
      positions.set(identity, { number: i + 1, count: devices.length })
    )
  }
  return positions
}

/** 同じ人の端末をまとめて、端末番号の順に並べる。人は先に出てきた順 */
export const groupByDevice = <T>(
  items: readonly T[],
  identityOf: (item: T) => string
) => {
  const byUser = new Map<string, T[]>()
  for (const item of items) {
    const userId = userIdFromIdentity(identityOf(item))
    byUser.set(userId, [...(byUser.get(userId) ?? []), item])
  }
  return Array.from(byUser.values()).flatMap(devices =>
    devices.toSorted((a, b) => {
      const [x, y] = [identityOf(a), identityOf(b)]
      return x < y ? -1 : x > y ? 1 : 0
    })
  )
}
