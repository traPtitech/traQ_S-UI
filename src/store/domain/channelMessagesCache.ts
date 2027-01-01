import { onScopeDispose } from 'vue'

import { defineStore } from 'pinia'

import { fetchChannelPage } from '/@/lib/timeline/sources'
import {
  DEFAULT_PAGE_SIZE,
  type TimelinePage,
  type TimelineSnapshot,
  type TimelineState
} from '/@/lib/timeline/timeline'
import { wsListener } from '/@/lib/websocket'
import { messageMitt, useMessagesStore } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

const MAX_CHANNELS = 30

type PendingPage = PromiseWithResolvers<TimelinePage> & {
  controller: AbortController
  deleted: Set<MessageId>
  scheduled: boolean
}

export const useChannelMessagesCache = defineStore(
  'domain/channelMessagesCache',
  () => {
    const { messagesMap, extendMessagesMap } = useMessagesStore()
    const snapshots = new Map<ChannelId, TimelineSnapshot>()
    const pending = new Map<ChannelId, PendingPage[]>()

    const restore = (channelId: ChannelId) => {
      const snapshot = snapshots.get(channelId)
      if (!snapshot) return

      snapshots.delete(channelId)

      // 非表示中の投稿を保持し続けず、途中に欠落のあるページは再取得
      if (
        !snapshot.ids.every(
          id => messagesMap.value.get(id)?.channelId === channelId
        )
      ) {
        return
      }

      snapshots.set(channelId, snapshot)

      return snapshot
    }

    const save = (channelId: ChannelId, state: TimelineSnapshot) => {
      snapshots.delete(channelId)
      if (!state.ids.length) return

      snapshots.set(channelId, {
        ids: state.ids.slice(-DEFAULT_PAGE_SIZE),
        hasOlder: state.hasOlder || state.ids.length > DEFAULT_PAGE_SIZE
      })

      if (snapshots.size > MAX_CHANNELS) {
        const oldest = snapshots.keys().next()
        if (!oldest.done) snapshots.delete(oldest.value)
      }
    }

    const remember = (channelId: ChannelId, state: TimelineState) => {
      if (state.synchronized && !state.hasNewer) save(channelId, state)
    }

    const invalidate = (channelId: ChannelId) => {
      snapshots.delete(channelId)

      for (const request of pending.get(channelId) ?? []) {
        request.controller.abort()
        request.reject(request.controller.signal.reason)
      }

      pending.delete(channelId)
    }

    const clear = () => {
      snapshots.clear()

      for (const channelId of pending.keys()) invalidate(channelId)
    }

    const requestLatest = (channelId: ChannelId, mode: 'prefetch' | 'open') => {
      const requests = pending.get(channelId) ?? []
      const current = requests.at(-1)

      // 表示前に送信済みのリクエストは、リスナー登録までの新着を取りこぼす可能性がある。
      if (current && (mode === 'prefetch' || current.scheduled)) return current

      const request: PendingPage = {
        ...Promise.withResolvers<TimelinePage>(),
        controller: new AbortController(),
        deleted: new Set(),
        scheduled: mode === 'open'
      }
      requests.push(request)
      pending.set(channelId, requests)

      const fetchPage = async () => {
        const { signal } = request.controller

        try {
          signal.throwIfAborted()
          request.scheduled = false
          const page = await fetchChannelPage(
            channelId,
            'desc',
            undefined,
            signal
          )
          signal.throwIfAborted()

          const messages = page.messages.filter(
            message => !request.deleted.has(message.id)
          )
          extendMessagesMap(messages)
          save(channelId, {
            ids: messages.map(message => message.id),
            hasOlder: page.hasOlder
          })

          // 後発の取得が先に完了した場合、先行する画面にも同じ最新ページを渡す。
          const completed = requests.splice(0, requests.indexOf(request) + 1)
          for (const current of completed) {
            current.resolve({ ...page, messages })
            if (current !== request) current.controller.abort()
          }
        } catch (error) {
          if (signal.aborted) return

          requests.splice(requests.indexOf(request), 1)
          request.reject(error)
        } finally {
          if (!requests.length && pending.get(channelId) === requests) {
            pending.delete(channelId)
          }
        }
      }

      // 同時に開いた画面では送信前のリクエストを共有する。
      if (request.scheduled) queueMicrotask(fetchPage)
      else void fetchPage()

      return request
    }

    const prefetchLatest = async (channelId: ChannelId) => {
      if (restore(channelId)) return

      const request = requestLatest(channelId, 'prefetch')
      await request.promise.catch(() => undefined)
    }

    const openLatest = (
      channelId: ChannelId,
      preview?: (snapshot: TimelineSnapshot) => void
    ): Promise<TimelinePage> => {
      const request = requestLatest(channelId, 'open')
      if (!preview) return request.promise

      const snapshot = restore(channelId)
      if (snapshot) {
        preview(snapshot)

        return request.promise
      }

      const previous = pending.get(channelId)?.at(-2)
      if (previous) {
        void previous.promise.then(
          () => {
            if (!pending.get(channelId)?.includes(request)) return

            const snapshot = restore(channelId)
            if (snapshot) preview(snapshot)
          },
          () => undefined
        )
      }

      return request.promise
    }

    const onDelete = (id: MessageId) => {
      for (const requests of pending.values()) {
        for (const request of requests) request.deleted.add(id)
      }
    }

    const onChannelDeleted = ({ id }: { id: ChannelId }) => invalidate(id)
    const onReconnect = () => snapshots.clear()

    messageMitt.on('deleteMessage', onDelete)
    wsListener.on('CHANNEL_DELETED', onChannelDeleted)
    wsListener.on('reconnect', onReconnect)
    wsListener.on('reset', clear)

    onScopeDispose(() => {
      messageMitt.off('deleteMessage', onDelete)
      wsListener.off('CHANNEL_DELETED', onChannelDeleted)
      wsListener.off('reconnect', onReconnect)
      wsListener.off('reset', clear)
      clear()
    })

    return { restore, remember, prefetchLatest, openLatest, invalidate }
  }
)
