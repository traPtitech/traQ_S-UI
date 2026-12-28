<script setup lang="ts">
import ClickOutside from '/@/components/UI/ClickOutside'
import FormButton from '/@/components/UI/FormButton.vue'
import { useCameraSettings } from '/@/composables/qall/useCameraSettings'
import { useQall } from '/@/composables/qall/useQall'
import type { BackgroundType } from '/@/lib/qall/cameraBackground'

defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const backgroundNames: Record<BackgroundType, string> = {
  original: '何もしない',
  blur: 'ぼかし',
  file: 'ファイル',
  screen: '画面配信'
}

const {
  supportedBackgrounds,
  videoInputs,
  selectedCameraId,
  isSelectedCameraMissing,
  backgroundType,
  backgroundFile,
  startCamera
} = useCameraSettings()
const { isCameraOn, isCameraStarting } = useQall()

const handleFileChange = (e: Event) => {
  const target = e.target as HTMLInputElement
  if (target.files?.[0]) {
    backgroundFile.value = target.files[0]
    emit('close')
  }
}

const handleAddCameraTrack = async () => {
  emit('close')
  await startCamera()
}

const handleClose = () => {
  emit('close')
}
</script>

<template>
  <div v-if="open" :class="$style.popoverContainer">
    <ClickOutside @click-outside="handleClose">
      <div :class="$style.popoverContent">
        <div>
          <h3 :class="$style.popoverTitle">カメラ設定</h3>
          <div :class="$style.formGroup">
            <div :class="$style.formItem">
              <label for="camera-select" :class="$style.formItemLabel"
                >カメラを選択</label
              >
              <select
                id="camera-select"
                v-model="selectedCameraId"
                :class="$style.input"
              >
                <option value="" disabled>選択してください</option>
                <option
                  v-for="device in videoInputs"
                  :key="device.deviceId"
                  :value="device.deviceId"
                >
                  {{ device.label || 'No Label' }}
                </option>
                <option
                  v-if="isSelectedCameraMissing"
                  :value="selectedCameraId"
                >
                  選択中のカメラ（未接続）
                </option>
              </select>
            </div>

            <div :class="$style.formItem">
              <label :class="$style.formItemLabel">背景を選択</label>
              <div :class="$style.radioGroup">
                <div
                  v-for="type in supportedBackgrounds"
                  :key="type"
                  :class="$style.radioItem"
                >
                  <input
                    :id="type"
                    v-model="backgroundType"
                    type="radio"
                    :value="type"
                  />
                  <label :for="type" :class="$style.radioLabel">
                    <span>{{ backgroundNames[type] }}</span>
                  </label>
                </div>
              </div>
            </div>

            <div v-if="backgroundType === 'file'" :class="$style.formItem">
              <button type="button" :class="$style.fileButton">
                背景画像を選択
                <input
                  type="file"
                  :class="$style.fileInput"
                  accept="image/*,video/*"
                  @change="handleFileChange"
                />
              </button>
              <p v-if="backgroundFile" :class="$style.fileName">
                選択中: {{ backgroundFile.name }}
              </p>
            </div>
            <p v-if="isCameraOn" :class="$style.note">
              ここでの変更は、今のカメラには反映されません。次に追加するカメラから使います。
            </p>
          </div>
        </div>

        <div :class="$style.actions">
          <FormButton
            label="カメラを追加"
            type="primary"
            :disabled="isCameraStarting"
            @click="handleAddCameraTrack"
          />
        </div>
      </div>
    </ClickOutside>
  </div>
</template>

<style module lang="scss">
.popoverContainer {
  position: absolute;
  z-index: 50;
  grid-row: 1 / -1;
  bottom: 24px;
  max-height: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  // ボタンの上に出すが、画面からはみ出さない
  left: clamp(0px, 50% - 44px, 100% - 20rem);
}

.popoverContent {
  overflow-y: auto;
  @include background-primary;
  @include color-ui-primary;
  padding: 24px;
  border-radius: 8px;
  width: 20rem;
  border: 1px solid $theme-text-primary-default;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
}

.popoverTitle {
  font-size: 1.25rem;
  margin-bottom: 16px;
  font-weight: bold;
}

.formGroup {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.formItem {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.formItemLabel {
  font-weight: bold;
}

.input {
  padding: 8px;
  border-radius: 4px;
  @include background-primary;
  @include color-ui-primary;
  border: 1px solid $theme-ui-secondary-default;
}

.radioGroup {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.radioItem {
  display: flex;
  align-items: center;
  gap: 8px;
}

.radioLabel {
  cursor: pointer;
  display: flex;
  align-items: center;
}

.fileButton {
  position: relative;
  padding: 12px 16px;
  border-radius: 4px;
  @include background-primary;
  @include color-ui-primary;
  border: 1px solid $theme-ui-secondary-default;
  cursor: pointer;
  overflow: hidden;
}

.fileInput {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.fileName {
  font-size: 0.875rem;
  color: $theme-text-secondary-default;
}

.note {
  @include color-ui-secondary;
  @include size-caption;
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
}
</style>
