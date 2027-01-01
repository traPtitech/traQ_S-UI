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

  const ensureClipFolder = async (id: ClipFolderId) =>
    clipFoldersMap.value.get(id) ?? folders.refreshOne(id)

  return {
    clipFoldersMap,
    ensureClipFolder,
    ensureClipFolders: folders.ensure,
    refreshClipFolders: folders.refresh
  }
})

export const useClipFoldersStore = convertToRefsStore(useClipFoldersStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useClipFoldersStorePinia, import.meta.hot)
  )
}
