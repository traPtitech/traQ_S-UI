import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useOpenLink } from '/@/composables/useOpenLink'
import { buildFilePath } from '/@/lib/apis'
import { constructFilesPath, openFileModal } from '/@/router'
import type { FileId } from '/@/types/entity-ids'

const useFileLink = (props: { fileId: FileId }) => {
  const route = useRoute()
  const router = useRouter()
  const { shouldOpenWithRouter } = useOpenLink()
  // href は `/files/:id` のままにし、`BASE_URL` が `/` 以外でも
  // base パス付きになるよう `router.resolve` を通す
  const fileLink = computed(
    () => router.resolve(constructFilesPath(props.fileId)).href
  )

  const onFileLinkClick = (event: MouseEvent) => {
    if (event.defaultPrevented || !shouldOpenWithRouter(event)) {
      return
    }

    event.preventDefault()
    openFileModal(router, route, props.fileId)
  }

  const onFileDownloadLinkClick = () => {
    location.href = buildFilePath(props.fileId, true)
  }
  return { fileLink, onFileLinkClick, onFileDownloadLinkClick }
}

export default useFileLink
