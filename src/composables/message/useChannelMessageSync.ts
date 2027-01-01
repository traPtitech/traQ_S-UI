import type { Message } from '@traptitech/traq'

import { computed, onScopeDispose, shallowRef } from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import { wsListener } from '/@/lib/websocket'
import { messageMitt } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

export const useChannelMessageSync = (
  channelId: () => ChannelId,
  append: (message: Message) => void | Promise<void>,
  refresh: () => Promise<void>,
  retryOnMessage: () => boolean = () => false
) => {
  const pending = shallowRef<{ buffer?: Map<MessageId, Message> }>()

  const begin = () => {
    pending.value = { buffer: new Map() }
  }

  // open と ready の間にマウントされた表示でも、補完前の新着で末尾を進めない。
  if (wsListener.waitingForPing) begin()
  useMittListener(wsListener, 'open', begin)

  const reset = () => {
    pending.value = undefined
  }

  useMittListener(wsListener, 'reset', reset)
  onScopeDispose(reset)

  useMittListener(messageMitt, 'deleteMessage', id => {
    pending.value?.buffer?.delete(id)
  })

  const synchronize = async (trigger: 'ready' | 'message') => {
    const batch = pending.value

    try {
      await refresh()

      if (!batch?.buffer || pending.value !== batch) return

      // 補完中に届いた新着でも一度だけ再試行する。
      if (trigger === 'ready' && batch.buffer.size && retryOnMessage()) {
        await refresh()
        if (pending.value !== batch) return
      }

      if (retryOnMessage()) return

      // 新着が続いても、既読の再開は補完時点までの描画準備だけを待つ。
      const messages = [...batch.buffer.values()]
      batch.buffer = undefined

      await Promise.all(
        messages
          .filter(message => message.channelId === channelId())
          .map(append)
      )
    } finally {
      if (pending.value === batch) pending.value = undefined
    }
  }

  useMittListener(wsListener, 'ready', () => synchronize('ready'))

  useMittListener(messageMitt, 'addMessage', ({ message }) => {
    if (message.channelId !== channelId()) return

    if (pending.value?.buffer) {
      pending.value.buffer.set(message.id, message)
    } else if (retryOnMessage()) {
      pending.value = { buffer: new Map([[message.id, message]]) }
      void synchronize('message')
    } else {
      void append(message)
    }
  })

  return computed(() => pending.value !== undefined)
}
