import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { buildFilePath } from '/@/lib/apis'
import { constructFilesPath, fileQueryKey } from '/@/router'
import type { FileId } from '/@/types/entity-ids'

const useFileLink = (props: { fileId: FileId }) => {
  const route = useRoute()
  const router = useRouter()
  /** hrefとしては `/files/:id` を維持する (新規タブ等で直接開けるように) */
  const fileLink = computed(() => constructFilesPath(props.fileId))

  /**
   * 通常クリック時は現在のパスと既存クエリを維持したまま
   * `?file={UUID}` を付けて遷移し、背景の画面の上でモーダルを開く。
   * 修飾キー付きクリック等はhref通りの遷移に任せる。
   */
  const onFileLinkClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    router.push({
      path: route.path,
      query: { ...route.query, [fileQueryKey]: props.fileId }
    })
  }

  const onFileDownloadLinkClick = () => {
    location.href = buildFilePath(props.fileId, true)
  }
  return { fileLink, onFileLinkClick, onFileDownloadLinkClick }
}

export default useFileLink
