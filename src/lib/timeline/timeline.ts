import type { Message } from '@traptitech/traq'

import { shallowReactive } from 'vue'

import type { EntityOwner } from '/@/lib/cache/entityCache'
import type { MessageId } from '/@/types/entity-ids'

import { createTimelineWindow } from './timelineWindow'

export const DEFAULT_PAGE_SIZE = 30
const MAX_MESSAGES = 600

export class TimelineCursorLostError extends Error {}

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
  maxPageSize: number
  initial(
    signal: AbortSignal,
    latest: boolean,
    preview?: (snapshot: TimelineSnapshot) => void
  ): Promise<TimelinePage>
  older(
    cursor: TimelineCursor,
    signal: AbortSignal,
    pageSize: number
  ): Promise<TimelinePage>
  newer(
    cursor: TimelineCursor | undefined,
    signal: AbortSignal,
    pageSize: number
  ): Promise<TimelinePage>
}

export type Direction = 'initial' | 'latest' | 'older' | 'newer'

export interface TimelineSnapshot {
  ids: readonly MessageId[]
  hasOlder: boolean
}

export interface TimelineState extends TimelineSnapshot {
  hasNewer: boolean
  synchronized: boolean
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
  { limit = MAX_MESSAGES }: { limit?: number } = {}
) => {
  const state = shallowReactive<TimelineState>({
    ids: [],
    hasOlder: false,
    hasNewer: false,
    synchronized: false,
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

    if (source.order === 'message' && state.failed === 'newer') {
      void load('newer')
    }

    if (
      !state.synchronized ||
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

  const fetchPage = (
    direction: Direction,
    signal: AbortSignal,
    pageSize: number
  ) => {
    switch (direction) {
      case 'initial':
        return source.initial(signal, false, snapshot => {
          if (signal.aborted || state.synchronized || state.ids.length) return

          history.preview(snapshot)
        })
      case 'latest':
        return source.initial(signal, true)
      case 'older': {
        const boundary = history.cursor('oldest')
        if (!state.hasOlder) return
        return boundary
          ? source.older(boundary, signal, pageSize)
          : source.initial(signal, true)
      }
      case 'newer':
        if (state.hasNewer) {
          return source.newer(history.cursor('newest'), signal, pageSize)
        }
        return
    }
  }

  const load = async (
    direction: Direction,
    pageSize = DEFAULT_PAGE_SIZE,
    beforeApply?: (signal: AbortSignal) => Promise<void> | undefined
  ) => {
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
      const request = fetchPage(
        direction,
        signal,
        Math.min(pageSize, source.maxPageSize)
      )
      if (!request) return

      state.loading = direction
      state.failed = null

      const page = await request
      if (signal.aborted) return

      const wait = beforeApply?.(signal)
      if (wait) {
        await wait
        if (signal.aborted) return
      }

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
    } catch (error) {
      if (!signal.aborted) {
        state.failed =
          error instanceof TimelineCursorLostError ? 'latest' : direction
      }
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
    if (!state.synchronized) return load('initial')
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
