export const userIdFromIdentity = (identity: string) => identity.slice(0, -37)

export const isSoundboardIdentity = (identity: string) =>
  identity.startsWith('soundboard-')

/** 同じ人の端末のうち何番目か。番号はIdentityの順に1から振る */
export type DevicePosition = { number: number; count: number }

/** 同じ人のほかの端末と区別する名前 */
export const labelDevice = (device: {
  isLocal: boolean
  position: DevicePosition
}) => {
  if (device.isLocal) return 'この端末'
  const { number, count } = device.position
  return count > 1 ? `端末${number}` : undefined
}

/** 同じ人の端末をまとめ、番号を付けて並べる。人は先に出てきた順 */
export const arrangeDevices = <T extends { identity: string }>(
  participants: readonly T[]
) => {
  const byUser = new Map<string, T[]>()
  for (const participant of participants) {
    const userId = userIdFromIdentity(participant.identity)
    byUser.set(userId, [...(byUser.get(userId) ?? []), participant])
  }
  return [...byUser].flatMap(([userId, devices]) =>
    devices
      .toSorted((a, b) => (a.identity < b.identity ? -1 : 1))
      .map((device, i) => ({
        ...device,
        userId,
        position: { number: i + 1, count: devices.length }
      }))
  )
}
