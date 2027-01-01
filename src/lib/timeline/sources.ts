import apis from '/@/lib/apis'
import type { ChannelId, ClipFolderId, MessageId } from '/@/types/entity-ids'

import {
  DEFAULT_PAGE_SIZE,
  type TimelineCursor,
  TimelineCursorLostError,
  type TimelinePage,
  type TimelineSnapshot,
  type TimelineSource
} from './timeline'

export const fetchChannelPage = async (
  channelId: ChannelId,
  order: 'asc' | 'desc',
  cursor: string | undefined,
  signal: AbortSignal,
  limit = DEFAULT_PAGE_SIZE
): Promise<TimelinePage> => {
  const { data, headers } = await apis.getMessages(
    channelId,
    limit,
    undefined,
    order === 'asc' ? cursor : undefined,
    order === 'desc' ? cursor : undefined,
    false,
    order,
    { signal }
  )
  const more = headers['x-traq-more'] === 'true'

  return {
    messages: order === 'asc' ? data : data.toReversed(),
    hasOlder: order === 'desc' && more,
    hasNewer: order === 'asc' && more
  }
}

export const channelSource = (
  channelId: ChannelId,
  openLatest: (
    channelId: ChannelId,
    preview?: (snapshot: TimelineSnapshot) => void
  ) => Promise<TimelinePage>,
  entryId?: MessageId
): TimelineSource => {
  return {
    order: 'message',
    maxPageSize: 90,
    async initial(signal, latest, preview) {
      if (latest) return openLatest(channelId)
      if (!entryId) return openLatest(channelId, preview)

      const { data: entry } = await apis.getMessage(entryId, { signal })

      if (entry.channelId !== channelId) {
        throw new Error('チャンネルが一致しません')
      }

      const [older, newer] = await Promise.all([
        fetchChannelPage(channelId, 'desc', entry.createdAt, signal),
        fetchChannelPage(channelId, 'asc', entry.createdAt, signal)
      ])

      return {
        messages: [...older.messages, entry, ...newer.messages],
        hasOlder: older.hasOlder,
        hasNewer: newer.hasNewer
      }
    },
    older: (cursor, signal, limit) =>
      fetchChannelPage(channelId, 'desc', cursor.createdAt, signal, limit),
    newer: (cursor, signal, limit) =>
      fetchChannelPage(channelId, 'asc', cursor?.createdAt, signal, limit)
  }
}

export const clipsSource = (folderId: ClipFolderId): TimelineSource => {
  const pageSize = DEFAULT_PAGE_SIZE
  const fetchPage = async (
    offset: number,
    signal: AbortSignal,
    limit = pageSize
  ) => {
    const { data, headers } = await apis.getClips(
      folderId,
      limit,
      offset,
      'desc',
      { signal }
    )

    return {
      messages: data.map(clip => clip.message),
      more: headers['x-traq-more'] === 'true'
    }
  }

  const initial = async (signal: AbortSignal) => {
    const page = await fetchPage(0, signal)

    return {
      messages: page.messages.reverse(),
      hasOlder: page.more,
      hasNewer: false
    }
  }

  // クリップ順は投稿日時と異なる。境界を重ねて取得し、追加・削除による offset のずれを吸収する。
  const adjacent = async (
    cursor: TimelineCursor,
    older: boolean,
    signal: AbortSignal
  ) => {
    let offset = Math.max(0, cursor.offset - (older ? 1 : pageSize))
    let { messages, more } = await fetchPage(offset, signal, pageSize + 2)
    let index = messages.findIndex(message => message.id === cursor.id)

    const needsMoreContext = () =>
      index < 0 ||
      (older
        ? index === messages.length - 1 && more
        : index === 0 && offset > 0)

    // 追加・削除で境界がずれた場合は、前後のクリップから探し直す。
    if (needsMoreContext()) {
      offset = Math.max(0, offset - 100)
      const page = await fetchPage(offset, signal, 200)
      messages = page.messages
      more = page.more
      index = messages.findIndex(message => message.id === cursor.id)

      if (needsMoreContext()) {
        throw new TimelineCursorLostError('クリップの取得位置が変わりました')
      }
    }

    const start = older ? index + 1 : Math.max(0, index - pageSize)
    const end = older ? start + pageSize : index

    return {
      messages: messages.slice(start, end).reverse(),
      hasOlder: more || end < messages.length,
      hasNewer: offset + start > 0,
      newerOffset: offset + start,
      offsetCorrection: offset + index - cursor.offset
    }
  }

  return {
    order: 'clip',
    maxPageSize: pageSize,
    initial,
    older: (cursor, signal) => adjacent(cursor, true, signal),
    newer: (cursor, signal) =>
      cursor ? adjacent(cursor, false, signal) : initial(signal)
  }
}
