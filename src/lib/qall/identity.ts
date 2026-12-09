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
