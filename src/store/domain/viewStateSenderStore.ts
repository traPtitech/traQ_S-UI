import { ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId } from '/@/types/entity-ids'

/**
 * /@/views/composables/useViewStateSenderで利用する情報を格納することを想定
 */
const useViewStateSenderStorePinia = defineStore(
  'domain/viewStateSenderStore',
  () => {
    const visibleLatest = ref(new Map<symbol, ChannelId>())
    /** タイピング中かどうか */
    const isTyping = ref(false)

    return { visibleLatest, isTyping }
  }
)

export const useViewStateSenderStore = convertToRefsStore(
  useViewStateSenderStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useViewStateSenderStorePinia, import.meta.hot)
  )
}
