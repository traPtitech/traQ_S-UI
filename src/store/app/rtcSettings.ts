import { toRefs } from 'vue'

import { promisifyRequest } from 'idb-keyval'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue, {
  key
} from '/@/composables/storage/useIndexedDbValue'
import { isObjectAndHasKey } from '/@/lib/basic/object'
import type { NoiseSuppressionType } from '/@/lib/webrtc/LocalStreamManager'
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

  const [state] = useIndexedDbValue(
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
          { masterVolume?: unknown; isEnabled?: unknown } | undefined
        >(getReq)
        if (!state) return
        delete state.isEnabled
        if (typeof state.masterVolume === 'number') {
          state.masterVolume = state.masterVolume / 2
        }
        const setReq = store.put(state, key)
        await promisifyRequest(setReq)
      }
    },
    initialValue
  )

  /**
   * 問題ないdeviceIdがセットされていることを確認する
   * セットされていなかったらセットする
   *
   * @returns 問題ないものがセットされているかどうか
   */
  const ensureDeviceIds = async () => {
    // 許可を求める
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach(track => track.stop())
    } catch {
      return false
    }

    let devices: MediaDeviceInfo[]
    try {
      devices = await navigator.mediaDevices.enumerateDevices()
    } catch {
      return false
    }
    if (devices.length === 0 || devices[0]?.label === '') {
      return false
    }

    const audioInputDevices = devices.filter(
      device => device.kind === 'audioinput'
    )

    const isAlreadySet = audioInputDevices.some(
      d => d.deviceId === state.audioInputDeviceId
    )
    if (isAlreadySet) return true

    // デフォルトをセットする
    if (audioInputDevices[0]) {
      state.audioInputDeviceId = audioInputDevices[0].deviceId
      return true
    }
    return false
  }

  return { ...toRefs(state), ensureDeviceIds }
})

export const useRtcSettings = convertToRefsStore(useRtcSettingsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRtcSettingsPinia, import.meta.hot))
}
