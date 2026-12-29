import type { InjectionKey } from 'vue'

import type { MessageId } from '/@/types/entity-ids'

import type { LoadingDirection } from './composables/useMessagesFetcher'

export const legacyMessageObserverKey: InjectionKey<boolean> = Symbol(
  'legacyMessageObserver'
)

export type MessageScrollerProps = {
  messageIds: MessageId[]
  isReachedEnd: boolean
  isReachedLatest: boolean
  isLoading?: boolean
  entryMessageId?: MessageId
  lastLoadingDirection: LoadingDirection
}
