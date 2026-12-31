<template>
  <div>
    <div :class="$style.container">
      <ImageUpload v-model="stampImage" />
    </div>
    <div :class="$style.buttonContainer">
      <FormButton label="キャンセル" type="tertiary" @click="cancel" />
      <FormButton label="次へ" :loading="isChecking" @click="checkStampImage" />
    </div>
  </div>
</template>

<script lang="ts" setup>
import { type Ref, ref } from 'vue'

import ImageUpload from '/@/components/Settings/ImageUpload.vue'
import { imageSize } from '/@/components/Settings/StampTab/imageSize'
import FormButton from '/@/components/UI/FormButton.vue'
import { formatResizeError } from '/@/lib/apis'
import { compressUploadImage } from '/@/lib/image/compressUploadImage'
import { useModalStore } from '/@/store/ui/modal'
import { useToastStore } from '/@/store/ui/toast'

const props = defineProps<{
  file: File
}>()
const emit = defineEmits<{
  (e: 'updateFile', file: File): void
}>()

const { popModal } = useModalStore()

const stampImage = ref<File>(props.file)

const useCheckStamp = (stampImage: Ref<File>) => {
  const { addErrorToast } = useToastStore()
  const isChecking = ref(false)

  const checkStampImage = async () => {
    if (!stampImage.value) return
    isChecking.value = true
    try {
      const size = await imageSize(stampImage.value)
      if (size.height !== size.width) {
        addErrorToast('画像が正方形ではありません。編集してください')
        return
      }
      stampImage.value = await compressUploadImage(stampImage.value, 'stamp')
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('画像の整形に失敗しました', e)
      addErrorToast(formatResizeError(e, '画像の整形に失敗しました'))
    }
    emit('updateFile', stampImage.value)
    isChecking.value = false
  }

  return { isChecking, checkStampImage }
}

const { isChecking, checkStampImage } = useCheckStamp(stampImage)
const cancel = () => {
  popModal()
}
</script>

<style lang="scss" module>
.container {
  display: flex;
  justify-content: center;
}

.buttonContainer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  margin-top: 16px;
}
</style>
