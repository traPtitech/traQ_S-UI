import type { Message } from '@traptitech/traq'

import { timestampMicros } from '/@/lib/basic/date'
import type { MessageId } from '/@/types/entity-ids'

type MessagePosition = Pick<Message, 'id' | 'createdAt'>

export const compareMessagePosition = (
  a: MessagePosition,
  b: MessagePosition
) =>
  timestampMicros(a.createdAt) - timestampMicros(b.createdAt) ||
  a.id.localeCompare(b.id)

export const insertMessageInOrder = (
  ids: MessageId[],
  messages: ReadonlyMap<MessageId, MessagePosition>,
  message: MessagePosition
) => {
  const index = ids.findLastIndex(id => {
    const previous = messages.get(id)
    return !previous || compareMessagePosition(previous, message) <= 0
  })

  ids.splice(index + 1, 0, message.id)
}
