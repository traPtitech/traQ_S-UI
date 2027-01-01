import { ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { ChannelId } from '/@/types/entity-ids'

const useStarredChannelsPinia = defineStore('domain/starredChannels', () => {
  const starredChannelSet = ref(new Set<ChannelId>())

  const starredChannelsResource = useResource({
    load: async () => (await apis.getMyStars()).data,
    createBuffer: () => new Map<ChannelId, boolean>(),
    apply: (data, changes) => {
      const next = new Set(data)

      for (const [id, starred] of changes) {
        if (starred) next.add(id)
        else next.delete(id)
      }

      starredChannelSet.value = next
    },
    clear: () => {
      starredChannelSet.value.clear()
    }
  })

  const setStarred = (id: ChannelId, starred: boolean) => {
    starredChannelsResource.buffer?.set(id, starred)

    if (starred) starredChannelSet.value.add(id)
    else starredChannelSet.value.delete(id)
  }

  wsListener.on('CHANNEL_STARED', ({ id }) => setStarred(id, true))
  wsListener.on('CHANNEL_UNSTARED', ({ id }) => setStarred(id, false))
  wsListener.on('CHANNEL_DELETED', ({ id }) => setStarred(id, false))

  return {
    starredChannelSet,
    ensureStarredChannels: starredChannelsResource.ensure,
    refreshStarredChannels: starredChannelsResource.refresh
  }
})

export const useStarredChannels = convertToRefsStore(useStarredChannelsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useStarredChannelsPinia, import.meta.hot)
  )
}
