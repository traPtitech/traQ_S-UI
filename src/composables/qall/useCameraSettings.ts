import { computed, ref } from 'vue'

import { useQall } from '/@/composables/qall/useQall'
import {
  type BackgroundType,
  getSupportedBackgrounds
} from '/@/lib/qall/cameraBackground'
import { useToastStore } from '/@/store/ui/toast'

const videoInputs = ref<MediaDeviceInfo[]>([])
const chosenCameraId = ref('')
const backgroundType = ref<BackgroundType>('original')

/** 使うカメラ。まだ選んだことも使ったこともなければ先頭のカメラ。外れていても、ほかのカメラに替えない */
const selectedCameraId = computed({
  get: () => chosenCameraId.value || (videoInputs.value[0]?.deviceId ?? ''),
  set: id => {
    chosenCameraId.value = id
  }
})
/** 選んだカメラが一覧にないときに見せる名前 */
const unlistedCameraName = computed(() => {
  const ids = videoInputs.value.map(d => d.deviceId)
  if (chosenCameraId.value === '' || ids.includes(chosenCameraId.value)) {
    return undefined
  }
  // 使っている間しかIDを返さないブラウザもあるので、IDが分からないカメラだけなら、外れたとは言わない
  const areIdsHidden = ids.length > 0 && ids.every(id => id === '')
  return areIdsHidden ? '選択中のカメラ' : '選択中のカメラ（未接続）'
})

let lastList = 0
let shownList = 0
const updateVideoInputs = async () => {
  const list = ++lastList
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    // 先に始めた取得が後から返ってきても、新しい一覧を戻さない
    if (list < shownList) return
    shownList = list
    videoInputs.value = devices.filter(d => d.kind === 'videoinput')
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to list the cameras', e)
  }
}

/**
 * カメラと背景の設定。通話画面のボタンと詳細設定で同じものを使う。
 * 背景のファイルは通話ごと、ほかは次の通話でも使う
 */
export const useCameraSettings = () => {
  const { addCameraTrack, backgroundFile } = useQall()
  const { addErrorToast } = useToastStore()

  const startCamera = async () => {
    // 選んだつもりの背景なしで、実際の背景を映さない
    if (backgroundType.value === 'file' && !backgroundFile.value) {
      addErrorToast('背景画像を選択してください')
      return
    }
    const requestedId = selectedCameraId.value
    await addCameraTrack(
      requestedId,
      backgroundType.value,
      backgroundFile.value,
      openedId => {
        // 使ったカメラが外れても、次にほかのカメラを使わない。待つ間に選び直していたら、そちらを使う
        if (chosenCameraId.value === '') {
          chosenCameraId.value = openedId || requestedId
        }
      }
    )
    // 許可するまで名前とIDは分からず、使えなかったカメラは外れているかもしれないので、一覧を取り直す
    await updateVideoInputs()
  }

  return {
    supportedBackgrounds: getSupportedBackgrounds(),
    videoInputs,
    selectedCameraId,
    unlistedCameraName,
    backgroundType,
    backgroundFile,
    updateVideoInputs,
    startCamera
  }
}
