import { computed, ref } from 'vue'

import { useQall } from '/@/composables/qall/useQall'
import { useToastStore } from '/@/store/ui/toast'

const videoInputs = ref<MediaDeviceInfo[]>([])
const chosenCameraId = ref('')
const backgroundType = ref<'original' | 'blur' | 'file' | 'screen'>('original')

/** 使うカメラ。まだ選んでいないか、選んだものがなければ先頭のカメラ */
const selectedVideoInput = computed(
  () =>
    videoInputs.value.find(d => d.deviceId === chosenCameraId.value) ??
    videoInputs.value[0]
)
const selectedCameraId = computed({
  get: () => selectedVideoInput.value?.deviceId ?? '',
  set: id => {
    chosenCameraId.value = id
  }
})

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
  const { addErrorToast, addInfoToast } = useToastStore()

  const startCamera = async () => {
    // 選んだつもりの背景なしで、実際の背景を映さない
    if (backgroundType.value === 'file' && !backgroundFile.value) {
      addErrorToast('背景画像を選択してください')
      return
    }
    if (
      chosenCameraId.value !== '' &&
      selectedCameraId.value !== chosenCameraId.value
    ) {
      addInfoToast('選んだカメラが見つからないため、別のカメラを使います')
    }
    const isAdded = await addCameraTrack(
      selectedVideoInput.value,
      backgroundType.value,
      backgroundFile.value
    )
    // 許可するまでカメラの名前とIDは分からないので、使えたら一覧を取り直す
    if (isAdded) await updateVideoInputs()
  }

  return {
    videoInputs,
    selectedCameraId,
    backgroundType,
    backgroundFile,
    updateVideoInputs,
    startCamera
  }
}
