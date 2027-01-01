import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { useStampsStore } from '/@/store/entities/stamps'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { StampId } from '/@/types/entity-ids'

const useStampHistoryPinia = defineStore('domain/stampHistory', () => {
  const stampsStore = useStampsStore()

  const stampHistory = ref(new Map<StampId, Date>())
  const recentStampIds = computed(() =>
    [...stampHistory.value.entries()]
      .filter(([stampId]) => stampsStore.stampsMap.value.has(stampId))
      .sort((e1, e2) => {
        // 日付の降順
        if (e1[1] > e2[1]) return -1
        if (e1[1] < e2[1]) return 1
        return 0
      })
      .map(([key]) => key)
  )
  const upsertLocalStampHistory = (stampId: StampId, datetime: Date) => {
    stampHistoryResource.buffer?.set(stampId, datetime)
    stampHistory.value.set(stampId, datetime)
  }

  const stampHistoryResource = useResource({
    load: async () => (await apis.getMyStampHistory()).data,
    createBuffer: () => new Map<StampId, Date>(),
    apply: (data, used) => {
      const history = new Map(data.map(h => [h.stampId, new Date(h.datetime)]))

      for (const [id, date] of used) {
        const saved = history.get(id)
        if (!saved || date > saved) history.set(id, date)
      }

      stampHistory.value = history
    },
    clear: () => {
      stampHistory.value.clear()
    },
    syncOnReady: false
  })

  return {
    recentStampIds,
    upsertLocalStampHistory,
    ensureStampHistory: stampHistoryResource.ensure,
    refreshStampHistory: stampHistoryResource.refresh
  }
})

export const useStampHistory = convertToRefsStore(useStampHistoryPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useStampHistoryPinia, import.meta.hot))
}
