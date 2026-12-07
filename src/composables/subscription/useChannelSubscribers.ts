import { computed, ref, shallowRef, watch } from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { wsListener } from '/@/lib/websocket'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'
import type { ChannelId, UserId } from '/@/types/entity-ids'

const getChannelSubscribers = createSingleflight(
  apis.getChannelSubscribers.bind(apis)
)

/**
 * 閲覧中のチャンネルでないとwsからのイベントが来ないため変化しないので注意
 */
const useChannelSubscribers = (props: { channelId: ChannelId }) => {
  const subscribers = shallowRef<ReadonlySet<UserId>>()
  const loadFailed = ref(false)
  const loading = ref(false)
  const { threadsMap } = useThreadsStore()
  const { channelsMap } = useChannelsStore()
  const isForceNotification = computed(
    () => channelsMap.value.get(props.channelId)?.force === true
  )
  let latestRequest = 0

  const fetch = async (fresh = false) => {
    if (isForceNotification.value) return
    const channelId = props.channelId
    const request = ++latestRequest
    const isCurrent = () =>
      request === latestRequest &&
      channelId === props.channelId &&
      !isForceNotification.value
    loadFailed.value = false
    loading.value = true
    try {
      // 保存前から進行している取得の結果を再利用しない。
      const res = fresh
        ? await apis.getChannelSubscribers(channelId)
        : (await getChannelSubscribers(channelId))[0]
      if (isCurrent()) {
        subscribers.value = new Set(res.data)
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e)
      if (isCurrent()) {
        loadFailed.value = true
      }
    } finally {
      if (request === latestRequest) loading.value = false
    }
  }

  const reload = () => fetch(true)

  watch(
    [() => props.channelId, isForceNotification],
    ([id, forced], [previousId, previouslyForced]) => {
      latestRequest++
      subscribers.value = undefined
      loading.value = loadFailed.value = false
      if (!forced) void fetch(id === previousId && previouslyForced)
    },
    { immediate: true }
  )

  const getParentId = () => threadsMap.value.get(props.channelId)?.parentId
  const getParentForce = () => {
    const parentId = getParentId()
    return parentId ? channelsMap.value.get(parentId)?.force : undefined
  }
  watch(
    [() => props.channelId, getParentId, getParentForce],
    ([id, parent, force], [previousId, previousParent, previousForce]) => {
      if (
        id === previousId &&
        parent === previousParent &&
        force !== undefined &&
        previousForce !== undefined &&
        force !== previousForce
      ) {
        void reload()
      }
    }
  )
  useMittListener(wsListener, 'CHANNEL_SUBSCRIBERS_CHANGED', ({ id }) => {
    if (id === props.channelId || id === getParentId()) void reload()
  })
  useMittListener(wsListener, 'THREAD_SUBSCRIBERS_CHANGED', ({ id }) => {
    if (id === props.channelId) void reload()
  })
  useMittListener(
    wsListener,
    'THREAD_DEFAULT_SUBSCRIBERS_CHANGED',
    ({ id }) => {
      if (id === getParentId()) void reload()
    }
  )
  useMittListener(wsListener, 'reconnect', reload)

  return { subscribers, loading, loadFailed, reload }
}

export default useChannelSubscribers
