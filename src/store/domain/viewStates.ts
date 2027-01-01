import type { MyChannelViewState } from '@traptitech/traq'
import { ChannelViewState } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'

const useViewStatesStorePinia = defineStore('domain/viewStates', () => {
  const viewStates = ref(new Map<string, MyChannelViewState>())
  const viewStatesFetched = ref(false)
  const viewStatesInitialFetchPromise = useTrueChangedPromise(viewStatesFetched)

  const monitoringChannels = computed(
    () =>
      new Set(
        [...viewStates.value.values()]
          .filter(
            vs =>
              vs.state === ChannelViewState.Monitoring ||
              vs.state === ChannelViewState.Editing
          )
          .map(vs => vs.channelId)
      )
  )

  const fetchViewStates = useSyncedSnapshot({
    fetched: viewStatesFetched,
    load: async () => (await apis.getMyViewStates()).data,
    apply: data => {
      viewStates.value = new Map(data.map(v => [v.key, v]))
    },
    clear: () => {
      viewStates.value.clear()
    },
    changes: ['USER_VIEWSTATE_CHANGED']
  })

  wsListener.on('USER_VIEWSTATE_CHANGED', ({ view_states: newViewStates }) => {
    viewStates.value = new Map(newViewStates.map(v => [v.key, v]))
    viewStatesFetched.value = true
  })

  return {
    viewStatesInitialFetchPromise,
    monitoringChannels,
    fetchViewStates
  }
})

export const useViewStatesStore = convertToRefsStore(useViewStatesStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useViewStatesStorePinia, import.meta.hot)
  )
}
