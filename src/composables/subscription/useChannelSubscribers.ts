import {
  computed,
  effectScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch
} from 'vue'

import apis from '/@/lib/apis'
import { wsListener } from '/@/lib/websocket'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'
import type { ChannelId, UserId } from '/@/types/entity-ids'

const createSubscribers = (id: ChannelId) => {
  const { threadsMap } = useThreadsStore()
  const { channelsMap } = useChannelsStore()
  const parentId = computed(() => threadsMap.value.get(id)?.parentId)
  const isForceNotification = computed(
    () => channelsMap.value.get(id)?.force === true
  )
  const subscribers = shallowRef<ReadonlySet<UserId>>()
  const loading = ref(false)
  const loadFailed = ref(false)
  let revision = 0
  let writes = 0
  let dirty = false
  let disposed = false
  let inFlight: Promise<void> | undefined

  const load = async (request: number) => {
    try {
      const { data } = await apis.getChannelSubscribers(id)
      if (request === revision) subscribers.value = new Set(data)
    } catch (error) {
      if (request !== revision) return
      // eslint-disable-next-line no-console
      console.error(error)
      loadFailed.value = true
    } finally {
      if (request === revision) {
        inFlight = undefined
        if (dirty && !writes && !disposed && !isForceNotification.value) {
          dirty = false
          void reload()
        } else {
          loading.value = false
        }
      }
    }
  }

  const reload = () => {
    if (disposed || isForceNotification.value) return
    if (writes) {
      dirty = true
      return
    }
    if (inFlight) return inFlight
    loading.value = true
    loadFailed.value = false
    inFlight = load(++revision)
    return inFlight
  }

  // 保存中の WS 通知は最後の書き込み完了時にまとめて反映する。
  const save = async (userId: UserId, subscribe: boolean) => {
    if (isForceNotification.value) return
    writes++
    if (inFlight) {
      revision++
      inFlight = undefined
      dirty = true
    }
    try {
      await apis.editChannelSubscribers(id, {
        [subscribe ? 'on' : 'off']: [userId]
      })
      dirty = true
    } finally {
      writes--
      if (!writes && dirty) {
        dirty = false
        await reload()
      }
    }
  }

  watch(
    isForceNotification,
    forced => {
      revision++
      inFlight = undefined
      dirty = false
      subscribers.value = undefined
      loading.value = loadFailed.value = false
      if (!forced) void reload()
    },
    { immediate: true }
  )

  // 取得開始後の変更はレスポンスに含まれない場合があるため、完了後にまとめて再取得する。
  const invalidate = () => {
    if (inFlight) {
      dirty = true
      return
    }
    void reload()
  }

  watch(
    [
      parentId,
      () =>
        parentId.value
          ? channelsMap.value.get(parentId.value)?.force
          : undefined
    ],
    ([parent, force], [previousParent, previousForce]) => {
      if (
        parent === previousParent &&
        force !== undefined &&
        previousForce !== undefined &&
        force !== previousForce
      )
        invalidate()
    }
  )

  const onChannel = (event: { id: string }) => {
    if (event.id === id || event.id === parentId.value) invalidate()
  }
  const onThread = (event: { id: string }) => {
    if (event.id === id) invalidate()
  }
  const onDefault = (event: { id: string }) => {
    if (event.id === parentId.value) invalidate()
  }
  wsListener.on('CHANNEL_SUBSCRIBERS_CHANGED', onChannel)
  wsListener.on('THREAD_SUBSCRIBERS_CHANGED', onThread)
  wsListener.on('THREAD_DEFAULT_SUBSCRIBERS_CHANGED', onDefault)
  wsListener.on('reconnect', invalidate)
  onScopeDispose(() => {
    disposed = true
    wsListener.off('CHANNEL_SUBSCRIBERS_CHANGED', onChannel)
    wsListener.off('THREAD_SUBSCRIBERS_CHANGED', onThread)
    wsListener.off('THREAD_DEFAULT_SUBSCRIBERS_CHANGED', onDefault)
    wsListener.off('reconnect', invalidate)
  })
  return { subscribers, loading, loadFailed, isForceNotification, reload, save }
}

type State = ReturnType<typeof createSubscribers>
const entries = new Map<
  ChannelId,
  { state: State; users: number; dispose: () => void }
>()

const useChannelSubscribers = (props: { channelId: ChannelId }) => {
  const current = shallowRef<State>()
  watch(
    () => props.channelId,
    (id, _, cleanup) => {
      let entry = entries.get(id)
      if (!entry) {
        const scope = effectScope(true)
        const state = scope.run(() => createSubscribers(id))
        if (!state) return
        entry = { state, users: 0, dispose: () => scope.stop() }
        entries.set(id, entry)
      }
      current.value = entry.state
      entry.users++
      cleanup(() => {
        if (--entry.users === 0) {
          entry.dispose()
          entries.delete(id)
        }
      })
    },
    { immediate: true, flush: 'sync' }
  )
  return {
    subscribers: computed(() => current.value?.subscribers.value),
    loading: computed(() => current.value?.loading.value ?? false),
    loadFailed: computed(() => current.value?.loadFailed.value ?? false),
    isForceNotification: computed(
      () => current.value?.isForceNotification.value ?? false
    ),
    reload: () => current.value?.reload(),
    save: (userId: UserId, subscribe: boolean) =>
      current.value?.save(userId, subscribe)
  }
}

export default useChannelSubscribers
