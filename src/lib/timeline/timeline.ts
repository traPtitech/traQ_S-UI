import type { Message } from '@traptitech/traq'

import { shallowReactive } from 'vue'

import type { EntityOwner } from '/@/lib/cache/entityCache'
import type { MessageId } from '/@/types/entity-ids'

import { createTimelineWindow } from './timelineWindow'

export const PAGE_SIZE = 30
const MAX_MESSAGES = PAGE_SIZE * 20

export interface TimelinePage {
  messages: Message[]
  hasOlder: boolean
  hasNewer: boolean
  newerOffset?: number
  offsetCorrection?: number
}

export interface TimelineCursor {
  id: MessageId
  createdAt: string
  offset: number
}

export interface TimelineSource {
  order: 'message' | 'clip'
  initial(signal: AbortSignal, latest: boolean): Promise<TimelinePage>
  older(cursor: TimelineCursor, signal: AbortSignal): Promise<TimelinePage>
  newer(
    cursor: TimelineCursor | undefined,
    signal: AbortSignal
  ): Promise<TimelinePage>
}

export type Direction = 'initial' | 'latest' | 'older' | 'newer'

export interface TimelineState {
  ids: readonly MessageId[]
  hasOlder: boolean
  hasNewer: boolean
  ready: boolean
  loading: Direction | null
  failed: Direction | null
}

export interface MessageCache {
  messagesMap: ReadonlyMap<MessageId, Message>
  extendMessagesMap(messages: Message[]): void
  createMessageOwner(): EntityOwner<MessageId>
}

export const createTimeline = (
  source: TimelineSource,
  cache: MessageCache,
  limit = MAX_MESSAGES
) => {
  const state = shallowReactive<TimelineState>({
    ids: [],
    hasOlder: false,
    hasNewer: false,
    ready: false,
    loading: null,
    failed: null
  })

  const history = createTimelineWindow(state, cache, source.order, limit)
  const pending = new Map<MessageId, Message>()
  const removedDuringLoad = new Set<MessageId>()
  let controller = new AbortController()
  let resync = false

  const append = (message: Message) => {
    if (controller.signal.aborted || state.ids.includes(message.id)) return

    if (
      !state.ready ||
      state.hasNewer ||
      resync ||
      state.loading === 'latest'
    ) {
      if (state.loading && (state.loading !== 'older' || resync)) {
        pending.set(message.id, message)
        if (pending.size > limit) {
          pending.clear()
          resync = true
        }
      } else if (source.order === 'clip') {
        history.skipNewer()
      }

      return
    }

    history.append(message)
  }

  const remove = (id: MessageId) => {
    if (controller.signal.aborted) return
    if (state.loading) removedDuringLoad.add(id)
    pending.delete(id)
    history.remove(id)
  }

  const fetchPage = (direction: Direction, signal: AbortSignal) => {
    switch (direction) {
      case 'initial':
      case 'latest':
        return source.initial(signal, direction === 'latest')
      case 'older': {
        const boundary = history.cursor('oldest')
        if (!state.hasOlder) return
        return boundary
          ? source.older(boundary, signal)
          : source.initial(signal, true)
      }
      case 'newer':
        if (state.hasNewer) {
          return source.newer(history.cursor('newest'), signal)
        }
        return
    }
  }

  const load = async (direction: Direction) => {
    if (controller.signal.aborted) return
    if (state.loading) {
      if (direction !== 'latest') return
      controller.abort()
      controller = new AbortController()
      removedDuringLoad.clear()
      pending.clear()
      resync = false
    }

    const { signal } = controller

    try {
      const request = fetchPage(direction, signal)
      if (!request) return

      state.loading = direction
      state.failed = null

      const page = await request
      if (signal.aborted) return

      history.applyPage(direction, {
        ...page,
        messages: page.messages.filter(
          message => !removedDuringLoad.has(message.id)
        )
      })

      if (!resync && !state.hasNewer) {
        state.loading = null
        for (const message of pending.values()) append(message)
      }
    } catch {
      if (!signal.aborted) state.failed = direction
    } finally {
      if (!signal.aborted) {
        if (!resync || state.failed) pending.clear()
        removedDuringLoad.clear()
        state.loading = null
      }
    }

    if (resync && !signal.aborted && !state.failed) await reconnect()
  }

  const reconnect = async () => {
    if (controller.signal.aborted) return

    if (state.loading) {
      if (state.loading === 'older') state.hasNewer = true
      resync = true
      return
    }

    const deferred = resync
    resync = false
    if (!state.ready) return load('initial')
    if (state.hasNewer && !deferred && state.failed !== 'newer') return

    state.hasNewer = true
    await load('newer')
  }

  const dispose = () => {
    controller.abort()
    history.dispose()
    pending.clear()
    removedDuringLoad.clear()
  }

  return {
    state,
    load,
    reconnect,
    append,
    remove,
    setAnchor: history.setAnchor,
    dispose
  }
}

export type Timeline = ReturnType<typeof createTimeline>
