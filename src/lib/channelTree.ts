import type { Channel } from '@traptitech/traq'

import { compareStringInsensitive } from '/@/lib/basic/string'
import { nilUuid } from '/@/lib/basic/uuid'
import type { ChannelId } from '/@/types/entity-ids'

export const rootChannelId = nilUuid
export type RootChannelId = typeof rootChannelId

export type NormalizedChannel = Channel & { parentId: ChannelId }

export type ChannelLike = Pick<
  NormalizedChannel,
  'id' | 'name' | 'parentId' | 'children' | 'archived'
>

type ChannelTreeSource = Omit<ChannelLike, 'parentId'>

export interface ChannelTreeNode {
  id: ChannelId
  name: string
  children: ChannelTreeNode[]
  active: boolean
  archived: boolean
  /**
   * スキップされた子孫 (子から親への順番)
   */
  skippedAncestorNames?: string[]
}

export interface ChannelTree {
  children: ChannelTreeNode[]
}

const channelNameSortFunction = (
  node1: ChannelTreeNode,
  node2: ChannelTreeNode
) => {
  // sort by last ancestor name
  const lastAncestorName1 = node1.skippedAncestorNames?.at(-1)
  const lastAncestorName2 = node2.skippedAncestorNames?.at(-1)
  return compareStringInsensitive(
    lastAncestorName1 ?? node1.name,
    lastAncestorName2 ?? node2.name
  )
}

export const constructTree = (
  channel: ChannelTreeSource,
  channelEntities: ReadonlyMap<ChannelId, ChannelTreeSource>,
  subscribedChannels?: Set<ChannelId>,
  shouldSort = true
): ChannelTreeNode | undefined => {
  const isRootChannel = channel.id === rootChannelId
  const isSubscribed =
    isRootChannel || (subscribedChannels?.has(channel.id) ?? true)

  if (channel.children.length === 0) {
    // 葉チャンネル
    return isSubscribed
      ? {
          id: channel.id,
          name: channel.name,
          active: true,
          archived: channel.archived,
          children: []
        }
      : undefined
  }

  /** 表示しないものをフィルタした子孫チャンネル */
  const children = channel.children.flatMap(id => {
    const child = channelEntities.get(id)
    if (!child) {
      return []
    }
    const result = constructTree(child, channelEntities, subscribedChannels)
    if (result) {
      return [result]
    }
    return []
  })
  const unarchivedChildren = children.filter(child => !child.archived)

  if (shouldSort) {
    children.sort(channelNameSortFunction)
  }

  if (unarchivedChildren.length === 0 && !isSubscribed) {
    // 購読しておらず子もいなければ表示しない
    return undefined
  }
  if (unarchivedChildren.length === 1 && !isSubscribed) {
    // 購読していないが1つだけ子を持つ場合は自身のチャンネル名をつなげて子のみを表示する
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const child = unarchivedChildren[0]!
    const ancestorNames = child.skippedAncestorNames ?? []
    ancestorNames.push(channel.name)
    return {
      ...child,
      skippedAncestorNames: ancestorNames
    }
  }
  // 購読しているか複数の子を持つ場合は自身を表示する
  return {
    id: channel.id,
    name: channel.name,
    active: isSubscribed,
    archived: channel.archived,
    children
  }
}

export const createRootChannel = (
  children: ChannelId[]
): ChannelTreeSource => ({
  id: rootChannelId,
  name: '',
  archived: false,
  children
})

export const constructTreeFromIds = (
  channelIds: ChannelId[],
  channelEntities: ReadonlyMap<ChannelId, ChannelTreeSource>
) => {
  const treeWithDummyRoot = constructTree(
    createRootChannel(channelIds),
    channelEntities,
    undefined,
    false
  )
  return treeWithDummyRoot?.children ?? []
}

export const channelPathToId = (
  separatedPath: readonly string[],
  channelTree: Readonly<ChannelTree | ChannelTreeNode>
): string => {
  if (separatedPath[0] === undefined) {
    throw new Error('channelPathToId: Empty path')
  }

  const loweredChildName = separatedPath[0].toLowerCase()
  const nextTree = channelTree.children.find(
    child => child.name.toLowerCase() === loweredChildName
  )
  if (!nextTree) {
    throw new Error(`channelPathToId: No channel: ${separatedPath[0]}`)
  }
  if (separatedPath.length === 1) {
    return nextTree.id
  }

  return channelPathToId(separatedPath.slice(1), nextTree)
}
