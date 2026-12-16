import { computed, reactive } from 'vue'

import { isDefined } from '/@/lib/basic/array'
import { isAudio, isImage, isNonPreviewable, isVideo } from '/@/lib/basic/file'
import { useFileMetadata } from '/@/queries/messageResources'

const useFileMetaList = (props: { fileIds: string[] }) => {
  const files = useFileMetadata(() => props.fileIds)

  const fileMetaData = computed(() =>
    files.value.map(file => file.data).filter(isDefined)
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
  return { fileMetaDataState: state }
}

export default useFileMetaList
