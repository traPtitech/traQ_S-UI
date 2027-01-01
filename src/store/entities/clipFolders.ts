import type { ClipFolder } from '@traptitech/traq'

import { ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'
import type { ClipFolderId } from '/@/types/entity-ids'

const useClipFoldersStorePinia = defineStore('entities/clipFolders', () => {
  const clipFoldersMap = ref(new Map<ClipFolderId, ClipFolder>())
  const folders = useEntityCollection({
    entities: clipFoldersMap,
    loadAll: async () => (await apis.getClipFolders()).data,
    loadOne: async id => (await apis.getClipFolder(id)).data
  })

  wsListener.on('CLIP_FOLDER_CREATED', ({ id }) => folders.onChanged(id))
  wsListener.on('CLIP_FOLDER_UPDATED', ({ id }) => folders.onChanged(id))
  wsListener.on('CLIP_FOLDER_DELETED', ({ id }) => folders.remove(id))

  /** 起動時に個別取得が失敗した場合は一覧の再試行で遷移先を解決 */
  const ensureClipFolder = async (id: ClipFolderId) => {
    const cached = clipFoldersMap.value.get(id)
    if (cached) return cached

    try {
      return await folders.refreshOne(id)
    } catch {
      await folders.waitForAvailable()

      return clipFoldersMap.value.get(id)
    }
  }

  return {
    clipFoldersMap,
    ensureClipFolder,

    ensure: folders.ensure,
    refresh: folders.refresh
  }
})

export const useClipFoldersStore = convertToRefsStore(useClipFoldersStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useClipFoldersStorePinia, import.meta.hot)
  )
}
