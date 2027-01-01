import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { getFirstParam } from '/@/lib/basic/url'
import { channelIdToSimpleChannelPath } from '/@/lib/channel'
import { rootChannelId } from '/@/lib/channelTree'
import router, {
  RouteName,
  constructChannelPath,
  isNavigating
} from '/@/router'
import { useChannelsStore } from '/@/store/entities/channels'
import type { ChannelId } from '/@/types/entity-ids'

/**
 * 表示中のチャンネルや祖先の改名・移動を URL に反映
 *
 * 一覧と個別取得の反映順に依存しないよう解決済みの ID からパスを導出
 */
export const useChannelRouteSync = () => {
  const route = useRoute()
  const { channelsMap } = useChannelsStore()
  const resolvedChannelId = ref<ChannelId>()
  let replacingPath: string | undefined

  const channelPath = computed<string | undefined>(previous => {
    // 遷移先が確定してから再計算し中断された置換の繰り返しを防ぐ
    if (isNavigating.value) return previous

    const id = resolvedChannelId.value
    if (!id) return

    const channels = channelsMap.value
    const path = channelIdToSimpleChannelPath(id, channels)
    const root = path[0]

    // 親が未取得の間に短いパスで別のチャンネルへ遷移するのを防ぐ
    if (!root || channels.get(root.id)?.parentId !== rootChannelId) return

    return path.map(channel => channel.name).join('/')
  })

  watch(
    channelPath,
    async path => {
      if (!path || route.name !== RouteName.Channel) return
      if (path === getFirstParam(route.params['channel'])) return

      replacingPath = path

      try {
        await router.replace({
          path: constructChannelPath(path),
          query: route.query,
          hash: route.hash
        })
      } finally {
        if (replacingPath === path) replacingPath = undefined
      }
    },
    { flush: 'post' }
  )

  return {
    resolvedChannelId,
    isReplacingPath: (path: string) => replacingPath === path
  }
}
