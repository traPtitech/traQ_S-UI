import type { Channel } from '@traptitech/traq'

import { arrayToMap } from '/@/lib/basic/map'
import { type NormalizedChannel, rootChannelId } from '/@/lib/channelTree'
import type { ChannelId } from '/@/types/entity-ids'

// TODO: traPtitech/traQ#3802 のデプロイと @traptitech/traq の型更新後に normalizeChannel と NormalizedChannel を削除
export const normalizeChannel = (channel: Channel): NormalizedChannel => ({
  ...channel,
  parentId: channel.parentId ?? rootChannelId
})

export const wouldCreateCycle = (
  channel: NormalizedChannel,
  parent: NormalizedChannel | undefined,
  channels: ReadonlyMap<ChannelId, NormalizedChannel>
) => {
  const visited = new Set([channel.id])
  let ancestor = channels.get(channel.parentId) ?? parent

  while (ancestor) {
    if (visited.has(ancestor.id)) return true

    visited.add(ancestor.id)
    ancestor = channels.get(ancestor.parentId)
  }

  return false
}

/**
 * 取得中の変更をチャンネル一覧に反映して親子関係を復元
 *
 * 移動が重なって循環を検出した場合は再取得が必要なため `undefined` を返す
 */
export const mergeChannels = (
  data: Channel[],
  changes: ReadonlyMap<ChannelId, NormalizedChannel | undefined>
) => {
  const next = arrayToMap(data.map(normalizeChannel), 'id')
  if (!changes.size) return next

  for (const [id, channel] of changes) {
    if (channel) next.set(id, { ...channel })
    else next.delete(id)
  }

  // 移動前の祖先が一覧で初めて判明すると合成時に循環が生じることがある
  for (const channel of changes.values()) {
    if (channel && wouldCreateCycle(channel, undefined, next)) return
  }

  // 取得中の移動・追加・削除を反映するため合成後の親 ID から子一覧を再構築
  for (const channel of next.values()) channel.children = []
  for (const channel of next.values()) {
    next.get(channel.parentId)?.children.push(channel.id)
  }

  return next
}
