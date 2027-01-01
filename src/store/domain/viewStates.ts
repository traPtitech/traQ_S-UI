import { ChannelViewState } from '@traptitech/traq'

import { onScopeDispose, shallowRef } from 'vue'

import { createEventHook } from '@vueuse/core'
import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import type { UserViewStateChangedEvent } from '/@/lib/websocket/events'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { ChannelId } from '/@/types/entity-ids'

const useViewStatesStorePinia = defineStore('domain/viewStates', () => {
  const monitoringChannels = shallowRef(new Set<ChannelId>())

  const viewStatesResource = useResource({
    load: async () => (await apis.getMyViewStates()).data,
    apply: data => {
      monitoringChannels.value = new Set(
        data
          .filter(
            ({ state }) =>
              state === ChannelViewState.Monitoring ||
              state === ChannelViewState.Editing
          )
          .map(({ channelId }) => channelId)
      )
    },
    clear: () => {
      monitoringChannels.value = new Set()
    }
  })

  const monitoringChanges = createEventHook<ChannelId | undefined>()

  const update = (event: UserViewStateChangedEvent) => {
    const previous = monitoringChannels.value
    const previousKnown =
      viewStatesResource.available.value && !viewStatesResource.running
    viewStatesResource.replace(event.view_states)

    // 同期中は変更前の閲覧先が不明なため対象を絞れない
    if (!previousKnown) {
      void monitoringChanges.trigger(undefined)

      return
    }

    const current = monitoringChannels.value

    for (const id of new Set([...previous, ...current])) {
      if (previous.has(id) !== current.has(id)) {
        void monitoringChanges.trigger(id)
      }
    }
  }

  wsListener.on('USER_VIEWSTATE_CHANGED', update)
  onScopeDispose(() => wsListener.off('USER_VIEWSTATE_CHANGED', update))

  return {
    monitoringChannels,
    onMonitoringChange: monitoringChanges.on,

    ensureViewStates: viewStatesResource.ensure,
    refreshViewStates: viewStatesResource.refresh,
    waitForCurrentSync: viewStatesResource.waitForCurrentSync
  }
})

export const useViewStatesStore = convertToRefsStore(useViewStatesStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useViewStatesStorePinia, import.meta.hot)
  )
}
