import type { Message, UnreadChannel } from '@traptitech/traq'

import { onScopeDispose, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { checkBadgeAPISupport } from '/@/lib/dom/browser'
import { compareMessagePosition } from '/@/lib/messagePosition'
import { removeNotification } from '/@/lib/notification/notification'
import { wsListener } from '/@/lib/websocket'
import type { MessageReadEvent } from '/@/lib/websocket/events'
import { useMessagesStore } from '/@/store/entities/messages'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { ChannelId, DMChannelId } from '/@/types/entity-ids'

import { addUnread, readEffect } from './unread/unreadChannel'
import { createUnreadReconciler } from './unread/unreadReconciler'
import {
  type Lookup,
  createUnreadChanges,
  createUnreadSnapshot
} from './unread/unreadSnapshot'
import { useUnreadArrivals } from './unread/useUnreadArrivals'

type ReadPosition = NonNullable<MessageReadEvent['until']>
type PendingRead = {
  until: ReadPosition
  retry?: ReadPosition
}

const trySendRead = async (channelId: ChannelId, until: ReadPosition) => {
  try {
    await apis.readChannel(channelId, until.id)
    return true
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('チャンネルの既読処理に失敗しました', error)
    return false
  }
}

const isBadgingAPISupported = checkBadgeAPISupport()

const updateBadge = async (
  unreadChannelsMap: Map<ChannelId, UnreadChannel>
) => {
  if (!isBadgingAPISupported) return

  const unreadCount = [...unreadChannelsMap.values()].reduce(
    (acc, current) => acc + current.count,
    0
  )
  if (unreadCount > 0) {
    await navigator.setAppBadge(unreadCount)
  } else {
    await navigator.clearAppBadge()
  }
}

const useUnreadStorePinia = defineStore('domain/unread', () => {
  const { getCreationSequence } = useMessagesStore()

  const unreadChannelsMap = ref(
    new Map<ChannelId | DMChannelId, UnreadChannel>()
  )

  let snapshot = createUnreadSnapshot()

  const deleteUnreadChannel = (channelId: ChannelId) => {
    unreadChannelsMap.value.delete(channelId)
    updateBadge(unreadChannelsMap.value)
    removeNotification(channelId)
  }

  let pendingReads = new Map<ChannelId, PendingRead>()
  const reconciling = new Map<ChannelId, Lookup>()

  const applyRead = async (event: MessageReadEvent): Promise<void> => {
    const accepted = snapshot.recordRead(
      event,
      getCreationSequence(),
      unreadChannelsResource.buffer
    )
    if (!accepted) return

    const { id, until } = event
    const effect = readEffect(unreadChannelsMap.value.get(id), until)
    if (effect === 'delete') deleteUnreadChannel(id)
    if (effect === 'reconcile') return refreshUnreadChannel(id, until)
  }

  const refreshUnreadChannel = async (
    id: ChannelId,
    until?: MessageReadEvent['until']
  ): Promise<void> => {
    const unread = unreadChannelsMap.value.get(id)
    if (!unread) return

    const pending = reconciling.get(id)
    if (
      pending?.unread === unread &&
      (!until || pending.until?.id === until.id)
    ) {
      return
    }

    const lookup: Lookup = { unread, until }
    reconciling.set(id, lookup)
    const buffer = unreadChannelsResource.buffer
    buffer?.lookups.set(id, lookup)
    const sequence = getCreationSequence()

    try {
      const { data } = await apis.getMyUnreadChannels()
      if (reconciling.get(id) !== lookup) return

      // 新着で集計が変わった場合は現在の未読に既読分が残っているか再判定
      if (unreadChannelsMap.value.get(id) !== lookup.unread) {
        if (
          until &&
          readEffect(unreadChannelsMap.value.get(id), until) !== 'unchanged'
        ) {
          return applyRead({ id, until })
        }

        return
      }

      const remaining = data.find(channel => channel.channelId === id)
      const result = {
        entry: remaining,
        includedThrough: sequence,
        receivedThrough: getCreationSequence()
      }

      snapshot.recordChannel(id, result, buffer)

      if (!remaining) {
        deleteUnreadChannel(id)

        return
      }

      unreadChannelsMap.value.set(id, remaining)
      updateBadge(unreadChannelsMap.value)
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('未読の再取得に失敗しました', error)
    } finally {
      if (reconciling.get(id) === lookup) reconciling.delete(id)
    }
  }

  const readThrough = async ({
    channelId,
    id,
    createdAt
  }: Pick<Message, 'channelId' | 'id' | 'createdAt'>) => {
    const unread = unreadChannelsMap.value.get(channelId)
    if (!unread) return

    const until = { id, createdAt }
    const pending = pendingReads.get(channelId)
    if (
      pending &&
      (compareMessagePosition(pending.until, until) >= 0 ||
        readEffect(unread, pending.until) === 'delete')
    ) {
      // 先行する送信が失敗したときに備えて省略した既読要求の最新位置を保持
      if (!pending.retry || compareMessagePosition(pending.retry, until) < 0) {
        pending.retry = until
      }

      return
    }

    const current = pendingReads
    const request: PendingRead = { until }
    current.set(channelId, request)

    try {
      while (!(await trySendRead(channelId, request.until))) {
        const { retry } = request
        if (pendingReads.get(channelId) !== request || !retry) return

        const remaining = unreadChannelsMap.value.get(channelId)
        if (readEffect(remaining, retry) === 'unchanged') return

        request.until = retry
        request.retry = undefined
      }

      if (pendingReads === current) {
        await applyRead({ id: channelId, until: request.until })
      }
    } finally {
      if (pendingReads.get(channelId) === request) {
        pendingReads.delete(channelId)
      }
    }
  }

  const reconcile = createUnreadReconciler((): Promise<void> =>
    unreadChannelsResource.refreshAfterChange()
  )
  onScopeDispose(reconcile.cancel)

  const unreadChannelsResource = useResource({
    createBuffer: createUnreadChanges,
    load: async () => {
      const sequence = getCreationSequence()
      const { data } = await apis.getMyUnreadChannels()
      return { sequence, data }
    },
    apply: ({ data, sequence }, changes) => {
      const { next, needsReconciliation } = snapshot.merge(
        data,
        sequence,
        getCreationSequence(),
        changes
      )
      const previous = unreadChannelsMap.value
      unreadChannelsMap.value = next
      void updateBadge(next)

      if (needsReconciliation) reconcile()

      // 照合中に新着があった場合は別の集計として区別するため元の参照を維持
      for (const [id, lookup] of changes.lookups) {
        if (previous.get(id) === lookup.unread) {
          lookup.unread = unreadChannelsMap.value.get(id)
        }
      }
    },
    clear: () => {
      reconcile.cancel()
      pendingReads = new Map()
      reconciling.clear()
      arrivals.clear()
      snapshot = createUnreadSnapshot(getCreationSequence())
      unreadChannelsMap.value.clear()
      void updateBadge(unreadChannelsMap.value)
    }
  })

  wsListener.on('MESSAGE_READ', applyRead)

  const arrivals = useUnreadArrivals({
    getCreationSequence,
    getSnapshot: () => snapshot,
    getChanges: () => unreadChannelsResource.buffer,
    reconcile,
    add: arrival => {
      const id = arrival.message.channelId
      unreadChannelsMap.value.set(
        id,
        addUnread(unreadChannelsMap.value.get(id), arrival)
      )
      void updateBadge(unreadChannelsMap.value)
    }
  })

  return {
    unreadChannelsAvailable: unreadChannelsResource.available,
    unreadChannelsMap,
    readThrough,
    refreshUnreadChannel,
    ensureUnreadChannels: unreadChannelsResource.ensure,
    refreshUnreadChannels: unreadChannelsResource.refresh
  }
})

export const useUnreadStore = convertToRefsStore(useUnreadStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useUnreadStorePinia, import.meta.hot))
}
