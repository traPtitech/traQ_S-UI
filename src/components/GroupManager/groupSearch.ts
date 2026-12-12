import type { User, UserGroup } from '@traptitech/traq'

import { toRaw } from 'vue'

import type { UserId } from '/@/types/entity-ids'

const tokenize = (query: string): string[] =>
  query
    .trim()
    .toLowerCase()
    .split(/[\s\u3000]+/)
    .filter(Boolean)

const collectMatchedUserIds = (
  usersMap: ReadonlyMap<UserId, User>,
  token: string
): Set<UserId> => {
  const matched = new Set<UserId>()
  for (const user of usersMap.values()) {
    const lowerName = user.name.toLowerCase()
    if (
      lowerName.includes(token) ||
      `@${lowerName}`.includes(token) ||
      user.displayName.toLowerCase().includes(token)
    ) {
      matched.add(user.id)
    }
  }
  return matched
}

const matchesGroupToken = (
  group: UserGroup,
  token: string,
  matchedUserIds: ReadonlySet<UserId>
): boolean => {
  if (
    group.name.toLowerCase().includes(token) ||
    group.description.toLowerCase().includes(token) ||
    group.type.toLowerCase().includes(token)
  ) {
    return true
  }

  if (matchedUserIds.size > 0) {
    for (const adminId of group.admins) {
      if (matchedUserIds.has(adminId)) return true
    }
  }

  for (const member of group.members) {
    if (
      (matchedUserIds.size > 0 && matchedUserIds.has(member.id)) ||
      (member.role !== '' && member.role.toLowerCase().includes(token))
    ) {
      return true
    }
  }

  return false
}

export const filterGroups = (
  groups: readonly UserGroup[],
  usersMap: ReadonlyMap<UserId, User>,
  query: string
): readonly UserGroup[] => {
  const tokens = tokenize(query)
  if (tokens.length === 0) return groups

  const rawUsersMap = toRaw(usersMap)
  const matchedUsersByToken = tokens.map(token =>
    collectMatchedUserIds(rawUsersMap, token)
  )

  return groups.filter(group => {
    const rawGroup = toRaw(group)
    return tokens.every((token, index) => {
      const matchedUserIds = matchedUsersByToken[index]
      return (
        matchedUserIds !== undefined &&
        matchesGroupToken(rawGroup, token, matchedUserIds)
      )
    })
  })
}
