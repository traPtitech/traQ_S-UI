import { ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'
import type { ChannelId } from '/@/types/entity-ids'

const useStarredChannelsPinia = defineStore('domain/starredChannels', () => {
  const starredChannelSet = ref(new Set<ChannelId>())
  const starredChannelSetFetched = ref(false)

  const fetchStarredChannels = useSyncedSnapshot({
    fetched: starredChannelSetFetched,
    load: async () => (await apis.getMyStars()).data,
    apply: data => {
      starredChannelSet.value = new Set(data)
    },
    clear: () => {
      starredChannelSet.value.clear()
    },
    changes: ['CHANNEL_STARED', 'CHANNEL_UNSTARED', 'CHANNEL_DELETED']
  })

  wsListener.on('CHANNEL_STARED', ({ id }) => {
    starredChannelSet.value.add(id)
  })
  wsListener.on('CHANNEL_UNSTARED', ({ id }) => {
    starredChannelSet.value.delete(id)
  })
  wsListener.on('CHANNEL_DELETED', ({ id }) => {
    starredChannelSet.value.delete(id)
  })

  return {
    starredChannelSet,
    fetchStarredChannels
  }
})

export const useStarredChannels = convertToRefsStore(useStarredChannelsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useStarredChannelsPinia, import.meta.hot)
  )
}
