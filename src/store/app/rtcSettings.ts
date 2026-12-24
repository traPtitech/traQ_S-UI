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
  isMute: boolean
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
    voiceVolume: 1,
    isMute: false
  }

  const [state, restoring, restoringPromise] = useIndexedDbValue(
    'store/app/rtcSettings',
    5,
    {
      // migrate from vuex
      1: async getStore => {
        const vuexStore = await getVuexData()
        if (!vuexStore) return
        if (!isObjectAndHasKey(vuexStore, 'app')) return
        if (!isObjectAndHasKey(vuexStore.app, 'rtcSettings')) return
        const addReq = getStore().add(vuexStore.app.rtcSettings, key)
        await promisifyRequest(addReq)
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

      3: async getStore => {
        const store = getStore()
        const getReq = store.get(key)
        const state = await promisifyRequest<
          Record<string, unknown> | undefined
        >(getReq)
        const setReq = store.put({ ...state, isMute: false }, key)
        await promisifyRequest(setReq)
      },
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
        const state = await promisifyRequest<
          | {
              masterVolume?: unknown
              isEnabled?: unknown
              noiseSuppression?: unknown
            }
          | undefined
        >(getReq)
        // isEnabledを消すのと同じ書き込みで半分にするので、別のタブや中断で二度走っても半分にしない
        if (!state || !('isEnabled' in state)) return
        delete state.isEnabled
        if (typeof state.masterVolume === 'number') {
          state.masterVolume = state.masterVolume / 2
        }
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

  /**
   * マイクをまだ選んでいなければ、使えるものを選ぶ。
   * 選んだマイクが外れていても、つなぎ直したときに使えるよう選び直さない
   */
  const selectAvailableAudioInput = (devices: MediaDeviceInfo[]) => {
    if (state.audioInputDeviceId !== '') return
    const available = devices.find(
      device => device.kind === 'audioinput' && device.label !== ''
    )
    if (available) state.audioInputDeviceId = available.deviceId
  }

  /**
   * マイクを開いて機器の一覧を取り、まだ選んでいなければ使えるマイクを選ぶ
   *
   * @returns マイクを開いている間に取った一覧。取れなければundefined
   */
  const ensureDeviceIds = async () => {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      return undefined
    }
    // 使っている間しか名前を返さないブラウザがあるので、止める前に一覧を取る
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      selectAvailableAudioInput(devices)
      return devices
    } catch {
      return undefined
    } finally {
      stream.getTracks().forEach(track => track.stop())
    }
  }

  return {
    ...toRefs(state),
    ensureDeviceIds,
    selectAvailableAudioInput,
    restoring,
    restoringPromise
  }
})

export const useRtcSettings = convertToRefsStore(useRtcSettingsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRtcSettingsPinia, import.meta.hot))
}
