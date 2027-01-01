import type { Stamp } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { isDefined } from '/@/lib/basic/array'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'
import type { StampId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'

const initialRecentStampNames = ['ok_hand', 'thumbsup', 'eyes'] as const

const useStampsStorePinia = defineStore('entities/stamps', () => {
  // Unicode スタンプはセッション中に変化しないため再接続時も再利用
  let unicodeStamps: Promise<Stamp[]> | undefined
  const stampsMap = ref(new Map<StampId, Stamp>())

  const stamps = useEntityCollection({
    entities: stampsMap,
    loadAll: async () => {
      unicodeStamps ??= apis
        .getStamps(undefined, 'unicode')
        .then(res => res.data)
        .catch(error => {
          if (unicodeStamps === current) unicodeStamps = undefined
          throw error
        })
      const current = unicodeStamps
      const [unicode, { data: original }] = await Promise.all([
        current,
        apis.getStamps(undefined, 'original')
      ])
      return [...unicode, ...original]
    },
    loadOne: async id => (await apis.getStamp(id)).data,
    onReplace: () => entityMitt.emit('setStamps'),
    onUpsert: stamp => entityMitt.emit('setStamp', stamp),
    onRemove: id => entityMitt.emit('deleteStamp', id),
    onClear: () => {
      unicodeStamps = undefined
    }
  })

  const stampNameTable = computed(
    () =>
      new Map([...stampsMap.value.values()].map(stamp => [stamp.name, stamp]))
  )

  const initialRecentStamps = computed(() =>
    initialRecentStampNames
      .map(name => stampNameTable.value.get(name))
      .filter(isDefined)
  )

  const getStampByName = (name: string) => stampNameTable.value.get(name)

  wsListener.on('STAMP_CREATED', ({ id }) => stamps.onChanged(id))
  wsListener.on('STAMP_UPDATED', ({ id }) => stamps.onChanged(id))
  wsListener.on('STAMP_DELETED', ({ id }) => stamps.remove(id))

  return {
    stampsMap,
    stampsAvailable: stamps.available,
    waitForStamps: stamps.waitForAvailable,
    initialRecentStamps,
    getStampByName,
    ensureStamps: stamps.ensure,
    refreshStamps: stamps.refresh
  }
})

export const useStampsStore = convertToRefsStore(useStampsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useStampsStorePinia, import.meta.hot))
}
