import { computed, reactive, ref, watch } from 'vue'

import { isDefined } from '/@/lib/basic/array'
import { isAudio, isImage, isNonPreviewable, isVideo } from '/@/lib/basic/file'
import { useFileMetadata } from '/@/queries/messageResources'

const MAX_FILE_LAYOUT_WAIT_MS = 100

const useFileMetaList = (props: { fileIds: string[] }) => {
  const files = useFileMetadata(() => props.fileIds)

  const pending = computed(() => files.value.some(file => file.isPending))
  const waiting = ref(false)

  // 複数添付の最初の1枚を単体用の大きな画像として表示すると、後続の取得で本文がずれる。
  watch(
    () => files.value.length > 1 && pending.value,
    (partial, _, onCleanup) => {
      waiting.value = partial
      if (!partial) return

      const timeout = window.setTimeout(() => {
        waiting.value = false
      }, MAX_FILE_LAYOUT_WAIT_MS)
      onCleanup(() => window.clearTimeout(timeout))
    },
    { immediate: true }
  )

  const fileMetaData = computed(() =>
    waiting.value ? [] : files.value.map(file => file.data).filter(isDefined)
  )

  const state = reactive({
    images: computed(() =>
      fileMetaData.value.filter(
        meta => !isNonPreviewable(meta) && isImage(meta.mime)
      )
    ),
    videos: computed(() =>
      fileMetaData.value.filter(meta => isVideo(meta.mime))
    ),
    audios: computed(() =>
      fileMetaData.value.filter(meta => isAudio(meta.mime))
    ),
    files: computed(() =>
      fileMetaData.value.filter(meta => isNonPreviewable(meta))
    )
  })

  return { fileMetaDataState: state, pending }
}

export default useFileMetaList
