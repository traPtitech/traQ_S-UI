import { readonly, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { UserId } from '/@/types/entity-ids'

const useOnlineUsersPinia = defineStore('domain/onlineUsers', () => {
  const onlineUsers = ref(new Set<UserId>())
  const lastOnlineAt = ref(new Map<UserId, string>())

  const presence = useResource({
    restartOnReady: true,
    createBuffer: () => new Map<UserId, boolean>(),
    load: async () => (await apis.getOnlineUsers()).data,
    apply: (data, changes) => {
      const userIds = new Set(data)

      for (const [id, online] of changes) {
        if (online) userIds.add(id)
        else userIds.delete(id)
      }

      onlineUsers.value = userIds
    },
    clear: () => {
      onlineUsers.value.clear()
      lastOnlineAt.value.clear()
    }
  })

  const setUserOnline = (id: UserId, online: boolean) => {
    if (online) onlineUsers.value.add(id)
    else onlineUsers.value.delete(id)
    presence.buffer?.set(id, online)
  }

  wsListener.on('USER_ONLINE', ({ id }) => setUserOnline(id, true))

  wsListener.on('USER_OFFLINE', ({ id, last_online }) => {
    setUserOnline(id, false)
    if (last_online) lastOnlineAt.value.set(id, last_online)
  })

  return {
    onlineUsers: readonly(onlineUsers),
    onlineUsersAvailable: readonly(presence.available),
    lastOnlineAt: readonly(lastOnlineAt),
    ensureOnlineUsers: presence.ensure
  }
})

export const useOnlineUsers = convertToRefsStore(useOnlineUsersPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useOnlineUsersPinia, import.meta.hot))
}
