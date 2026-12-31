import { type Ref, toRef, unref } from 'vue'

import { useDebounceFn } from '@vueuse/core'
import { promisifyRequest } from 'idb-keyval'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue, {
  key
} from '/@/composables/storage/useIndexedDbValue'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'

const useUserVolumePinia = defineStore('store/app/userVolume', () => {
  const initialValue = {
    userVolumeMap: new Map<string, number>()
  }

  const [_state, _restoring, restoringPromise] = useIndexedDbValue(
    'store/app/userVolume',
    1,
    {
      1: async getStore => {
        const store = getStore()
        const setReq = store.put(initialValue, key)
        await promisifyRequest(setReq)
      }
    },
    initialValue
  )

  const state = toRef(() => _state.userVolumeMap)
  const getStore = (cId: string | Ref<string, string>) =>
    state.value.get(unref(cId))
  const setStore = (cId: string | Ref<string, string>, v: number) => {
    // 空のときは削除、空でないときはセット
    // コピーしないと参照が変わらないから上書きされる
    // toRawしちゃうとreactiveで包めなくなるので、そうはしない
    state.value.set(unref(cId), window.structuredClone(v))
  }

  const setUserVolume = useDebounceFn((userId: string, volume: number) => {
    setStore(userId, volume)
  }, 100)

  return {
    getStore,
    setStore,
    setUserVolume,
    restoringPromise
  }
})

export const useUserVolume = convertToRefsStore(useUserVolumePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useUserVolumePinia, import.meta.hot))
}
