import type { Stamp } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { isDefined } from '/@/lib/basic/array'
import { createSingleflight } from '/@/lib/basic/async'
import { arrayToMap } from '/@/lib/basic/map'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useTrueChangedPromise } from '/@/store/utils/promise'
import { useSyncedSnapshot } from '/@/store/utils/useSyncedSnapshot'
import type { StampId } from '/@/types/entity-ids'

import { entityMitt } from './mitt'
import type { CacheStrategy } from './utils'
import { fetchWithCacheStrategy } from './utils'

const getStamp = createSingleflight(apis.getStamp.bind(apis))

const initialRecentStampNames = ['ok_hand', 'thumbsup', 'eyes'] as const

const useStampsStorePinia = defineStore('entities/stamps', () => {
  // Unicode 一覧は同じセッションの再同期で再利用する。失敗時は次回取得し直す。
  let unicodeStamps: Stamp[] | undefined
  const getStamps = async () => {
    const [unicode, { data: original }] = await Promise.all([
      unicodeStamps ??
        apis.getStamps(undefined, 'unicode').then(res => res.data),
      apis.getStamps(undefined, 'original')
    ])
    return { unicode, original }
  }

  const stampsMap = ref(new Map<StampId, Stamp>())
  const stampsMapFetched = ref(false)
  const stampsMapInitialFetchPromise = useTrueChangedPromise(stampsMapFetched)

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
  const deleteStamp = (stampId: StampId) => {
    stampsMap.value.delete(stampId)
    entityMitt.emit('deleteStamp', stampId)
  }

  const fetchStamp = async ({
    stampId,
    cacheStrategy = 'waitForAllFetch'
  }: {
    stampId: StampId
    cacheStrategy?: CacheStrategy
  }) => {
    const stamp = await fetchWithCacheStrategy(
      cacheStrategy,
      stampsMap,
      stampId,
      stampsMapFetched.value,
      stampsMapInitialFetchPromise,
      getStamp,
      stamp => {
        stampsMap.value.set(stamp.id, stamp)
        entityMitt.emit('setStamp', stamp)
      }
    )
    return stamp
  }

  const fetchStamps = useSyncedSnapshot({
    fetched: stampsMapFetched,
    load: getStamps,
    apply: ({ unicode, original }) => {
      unicodeStamps = unicode
      stampsMap.value = arrayToMap([...unicode, ...original], 'id')
      entityMitt.emit('setStamps')
    },
    clear: () => {
      unicodeStamps = undefined
      stampsMap.value = new Map()
    },
    changes: ['STAMP_CREATED', 'STAMP_UPDATED', 'STAMP_DELETED']
  })

  wsListener.on('STAMP_CREATED', ({ id }) => {
    fetchStamp({ stampId: id })
  })
  wsListener.on('STAMP_UPDATED', ({ id }) => {
    fetchStamp({ stampId: id, cacheStrategy: 'forceFetch' })
  })
  wsListener.on('STAMP_DELETED', ({ id }) => {
    deleteStamp(id)
  })

  return {
    stampsMap,
    stampsMapFetched,
    stampsMapInitialFetchPromise,
    initialRecentStamps,
    getStampByName,
    fetchStamps
  }
})

export const useStampsStore = convertToRefsStore(useStampsStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useStampsStorePinia, import.meta.hot))
}
