import { computed, ref } from 'vue'

import { useQall } from '/@/composables/qall/useQall'
import { useToastStore } from '/@/store/ui/toast'

const videoInputs = ref<MediaDeviceInfo[]>([])
const chosenCameraId = ref('')
const backgroundType = ref<'original' | 'blur' | 'file' | 'screen'>('original')

/** 使うカメラ。まだ選んでいなければ先頭のカメラ。選んだものが外れていても、ほかのカメラに替えない */
const selectedCameraId = computed({
  get: () => chosenCameraId.value || (videoInputs.value[0]?.deviceId ?? ''),
  set: id => {
    chosenCameraId.value = id
  }
})
const isSelectedCameraMissing = computed(
  () =>
    chosenCameraId.value !== '' &&
    videoInputs.value.every(d => d.deviceId !== chosenCameraId.value)
)

const updateVideoInputs = async () => {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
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
    await addCameraTrack(
      selectedCameraId.value,
      backgroundType.value,
      backgroundFile.value
    )
    // 許可するまで名前とIDは分からず、使えなかったカメラは外れているかもしれないので、一覧を取り直す
    await updateVideoInputs()
  }

  return {
    videoInputs,
    selectedCameraId,
    isSelectedCameraMissing,
    backgroundType,
    backgroundFile,
    updateVideoInputs,
    startCamera
  }
}
