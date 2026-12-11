export const userIdFromIdentity = (identity: string) => identity.slice(0, -37)

export const isSoundboardIdentity = (identity: string) =>
  identity.startsWith('soundboard-')

export const deviceLabelOf = (
  identity: string,
  participantIdentities: readonly string[]
) => {
  const userId = userIdFromIdentity(identity)
  const devices = [...new Set([...participantIdentities, identity])]
    .filter(other => userIdFromIdentity(other) === userId)
    .toSorted()
  if (devices.length <= 1) return undefined
  return `端末${devices.indexOf(identity) + 1}`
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
