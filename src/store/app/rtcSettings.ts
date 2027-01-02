import { toRefs } from 'vue'

import { promisifyRequest } from 'idb-keyval'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue, {
  key
} from '/@/composables/storage/useIndexedDbValue'
import { isObjectAndHasKey } from '/@/lib/basic/object'
import type { NoiseSuppressionType } from '/@/lib/webrtc/noiseSuppression'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { getVuexData } from '/@/store/utils/migrateFromVuex'

type State = {
  masterVolume: number
  audioInputDeviceId: string
  audioOutputDeviceId: string
  noiseSuppression: NoiseSuppressionType
  noiseGateThreshold: number
  isTtsEnabled: boolean
  voiceName: string
  voicePitch: number
  voiceRate: number
  voiceVolume: number
}

const useRtcSettingsPinia = defineStore('app/rtcSettings', () => {
  const initialValue: State = {
    masterVolume: 0.5,
    audioInputDeviceId: '',
    audioOutputDeviceId: '',
    noiseSuppression: 'browser',
    noiseGateThreshold: -100,
    isTtsEnabled: false,
    voiceName: '',
    voicePitch: 1,
    voiceRate: 1.2,
    voiceVolume: 1
  }

  const [state, restoring, restoringPromise] = useIndexedDbValue(
    'store/app/rtcSettings',
    5,
    {
      // migrate from vuex
      1: async getStore => {
        const vuexStore = await getVuexData()
        const app = isObjectAndHasKey(vuexStore, 'app') && vuexStore.app
        const saved = isObjectAndHasKey(app, 'rtcSettings') && app.rtcSettings
        // 5で、設定を変えたことのない前からの利用者と見分けるため、新しい利用者には空の設定を残す
        // 同時に開いた別のタブの移行が、先に空の値を書いていることがある
        const setReq = getStore().put(saved || {}, key)
        await promisifyRequest(setReq)
      },
      // delete `isEchoCancellationEnabled` & `isNoiseReductionEnabled`
      2: async getStore => {
        const store = getStore()
        const getReq = store.get(key)
        const state = await promisifyRequest<
          | {
              isEchoCancellationEnabled?: boolean
              isNoiseReductionEnabled?: boolean
            }
          | undefined
        >(getReq)
        delete state?.isEchoCancellationEnabled
        delete state?.isNoiseReductionEnabled
        const setReq = store.put(state, key)
        await promisifyRequest(setReq)
      },
      // 3は、いまは使わないisMuteを足すだけだった。ほかの設定は消えて、既定値に戻っていた
      4: async getStore => {
        const store = getStore()
        const getReq = store.get(key)
        const state = await promisifyRequest<
          { noiseSuppression?: string } | undefined
        >(getReq)
        if (!state || state.noiseSuppression !== 'none') return
        const setReq = store.put({ ...state, noiseSuppression: 'browser' }, key)
        await promisifyRequest(setReq)
      },
      5: async getStore => {
        const store = getStore()
        const getReq = store.get(key)
        type OldState = {
          masterVolume?: unknown
          isEnabled?: unknown
          isMute?: unknown
          noiseSuppression?: unknown
        }
        // 何も保存していなければ、設定を変えたことのない前からの利用者
        const state = (await promisifyRequest<OldState | undefined>(
          getReq
        )) ?? { isEnabled: true }
        // 前の版の印を消すのと同じ書き込みで半分にするので、別のタブや中断で二度走っても半分にしない
        if (!('isEnabled' in state || 'isMute' in state)) return
        delete state.isEnabled
        delete state.isMute
        // 前の版で音量を変えていなければ、保存されていない。そのときの既定値は0.5だった
        const oldVolume =
          typeof state.masterVolume === 'number' ? state.masterVolume : 0.5
        state.masterVolume = oldVolume / 2
        // 版4の後に、古いタブが古い形のまま書き戻していることがある
        if (state.noiseSuppression === 'none') {
          state.noiseSuppression = 'browser'
        }
        const setReq = store.put(state, key)
        await promisifyRequest(setReq)
      }
    },
    initialValue
  )

  return {
    ...toRefs(state),
    restoring,
    restoringPromise
  }
})

export const useRtcSettings = convertToRefsStore(useRtcSettingsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRtcSettingsPinia, import.meta.hot))
}
