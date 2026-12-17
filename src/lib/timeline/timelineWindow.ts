import type { Message } from '@traptitech/traq'

import { timestampMicros } from '/@/lib/basic/date'
import type { MessageId } from '/@/types/entity-ids'

import type {
  Direction,
  MessageCache,
  TimelineCursor,
  TimelinePage,
  TimelineSource,
  TimelineState
} from './timeline'

const compareMessages = (a: Message, b: Message) =>
  timestampMicros(a.createdAt) - timestampMicros(b.createdAt) ||
  a.id.localeCompare(b.id)

export const createTimelineWindow = (
  state: TimelineState,
  cache: MessageCache,
  order: TimelineSource['order'],
  limit: number
) => {
  const owner = cache.createMessageOwner()
  for (const id of state.ids) owner.add(id)

  let anchor: MessageId | undefined
  let newerOffset = 0

  const cursor = (edge: 'oldest' | 'newest'): TimelineCursor | undefined => {
    const older = edge === 'oldest'
    const id = state.ids.at(older ? 0 : -1)
    const message = id && cache.messagesMap.get(id)
    if (!message) return

    return {
      id: message.id,
      createdAt: message.createdAt,
      offset: newerOffset + (older ? state.ids.length - 1 : 0)
    }
  }

  const trim = (ids: MessageId[], fromStart: boolean) => {
    const excess = ids.length - limit
    if (excess <= 0) return

    const removed = ids.splice(fromStart ? 0 : limit, excess)
    for (const id of removed) owner.delete(id)

    if (fromStart) {
      state.hasOlder = true
    } else {
      state.hasNewer = true
      newerOffset += excess
    }
  }

  const append = (message: Message) => {
    // 閲覧中の行を押し出す新着は、末尾に戻ったときに履歴から取得する。
    if (state.ids.length >= limit && anchor === state.ids[0]) {
      state.hasNewer = true
      newerOffset++
      return
    }

    const ids = [...state.ids]
    let index = ids.length

    if (order === 'message') {
      while (index > 0) {
        const id = ids[index - 1]
        if (!id) break
        const previous = cache.messagesMap.get(id)
        if (!previous || compareMessages(previous, message) <= 0) break
        index--
      }
    }

    owner.add(message.id)
    if (!cache.messagesMap.has(message.id)) cache.extendMessagesMap([message])
    ids.splice(index, 0, message.id)
    trim(ids, true)
    state.ids = ids
  }

  const remove = (id: MessageId) => {
    if (!state.ids.includes(id)) return

    state.ids = state.ids.filter(item => item !== id)
    owner.delete(id)
  }

  const applyPage = (direction: Direction, page: TimelinePage) => {
    const replacing = direction === 'initial' || direction === 'latest'
    const { messages } = page
    const incoming = messages.map(message => message.id)
    const current = replacing ? [] : state.ids
    const combined =
      direction === 'older'
        ? [...incoming, ...current]
        : [...current, ...incoming]
    const ids = [...new Set(combined)]

    if (!replacing) {
      const more = direction === 'older' ? page.hasOlder : page.hasNewer
      if (more && ids.length === state.ids.length) {
        throw new Error('メッセージの取得範囲を更新できませんでした')
      }

      // 通信中に反対側までスクロールした場合は、現在の表示範囲を優先する。
      const position = anchor ? ids.indexOf(anchor) : -1
      if (
        position >= 0 &&
        (direction === 'older'
          ? position >= limit
          : position < ids.length - limit)
      ) {
        return
      }
    }

    // ページ全体を保護してから、共有キャッシュに書き込む。
    for (const id of incoming) owner.add(id)
    cache.extendMessagesMap(messages)

    if (replacing) {
      const retained = new Set(ids)
      for (const id of state.ids) {
        if (!retained.has(id)) owner.delete(id)
      }
      anchor = undefined
    }

    if (direction !== 'newer') state.hasOlder = page.hasOlder
    if (direction === 'older') {
      newerOffset = Math.max(0, newerOffset + (page.offsetCorrection ?? 0))
    } else {
      newerOffset = page.newerOffset ?? 0
      state.hasNewer = page.hasNewer
    }

    trim(ids, direction !== 'older')
    if (
      ids.length !== state.ids.length ||
      ids.some((id, index) => id !== state.ids[index])
    ) {
      state.ids = ids
    }

    state.synchronized = true
  }

  return {
    cursor,
    append,
    remove,
    applyPage,
    setAnchor: (id: MessageId) => {
      anchor = id
    },
    skipNewer: () => {
      newerOffset++
    },
    dispose: owner.dispose
  }
}
