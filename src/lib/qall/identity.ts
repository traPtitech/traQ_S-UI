export const userIdFromIdentity = (identity: string) => identity.slice(0, -37)

export const isSoundboardIdentity = (identity: string) =>
  identity.startsWith('soundboard-')
