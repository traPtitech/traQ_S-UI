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
  /**
   * hrefとしては `/files/:id` を維持する (新規タブ等で直接開けるように)。
   * `router.resolve` を通して `BASE_URL` が `/` 以外の環境でも
   * baseパス付きのhrefにする
   */
  const fileLink = computed(
    () => router.resolve(constructFilesPath(props.fileId)).href
  )

  /**
   * 通常クリック時は `?file={UUID}` を付けて背景の画面の上で
   * モーダルを開く。保持すべきforward historyがある場合のみ
   * `openFileModal` がreplaceで開き、それ以外はpushで開く。
   * モーダルを表示できないルートでは
   * `/files/:id` へ遷移する。修飾キー付きクリック等はhref通りの遷移に任せる。
   */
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
