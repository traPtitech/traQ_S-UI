import type { ActivityTimelineMessage } from '@traptitech/traq'

import { onActivated, onMounted, onScopeDispose, shallowRef, watch } from 'vue'

import useMittListener from '/@/composables/utils/useMittListener'
import apis from '/@/lib/apis'
import { timestampMicros } from '/@/lib/basic/date'
import { createRefreshController } from '/@/lib/basic/refreshController'
import { compareMessagePosition } from '/@/lib/messagePosition'
import { setTimelineStreamingState, wsListener } from '/@/lib/websocket'
import { useBrowserSettings } from '/@/store/app/browserSettings'
import { useSubscriptionStore } from '/@/store/domain/subscription'
import { useChannelsStore } from '/@/store/entities/channels'
import { messageMitt } from '/@/store/entities/messages'
import type { ChannelId, MessageId } from '/@/types/entity-ids'

export const ACTIVITY_LENGTH = 50

type Change =
  | { type: 'add' | 'edit'; message: ActivityTimelineMessage }
  | { type: 'delete'; id: MessageId }

const applyChange = (timeline: ActivityTimelineMessage[], change: Change) => {
  if (change.type === 'delete') {
    return timeline.filter(item => item.id !== change.id)
  }

  const { message } = change
  const index = timeline.findIndex(item => item.id === message.id)
  const previous = timeline[index]

  if (previous) {
    if (
      timestampMicros(message.updatedAt) < timestampMicros(previous.updatedAt)
    ) {
      return timeline
    }

    return timeline.with(index, message)
  }

  if (change.type === 'edit') return timeline

  const next = [...timeline]

  const position = next.findIndex(
    item => compareMessagePosition(item, message) < 0
  )
  next.splice(position < 0 ? next.length : position, 0, message)

  return next
}

/**
 * 取得した投稿に変更を反映して表示対象を選択
 *
 * 新着が途中で削除されたときに直前の投稿を残すため
 * チャンネルごとの絞り込みと件数制限は全変更の反映後に行う
 */
const buildTimeline = (
  messages: ActivityTimelineMessage[],
  changes: Change[],
  perChannel: boolean
) => {
  const timeline = changes.reduce(applyChange, messages)
  if (!perChannel) return timeline.slice(0, ACTIVITY_LENGTH * 2)

  const seen = new Set<ChannelId>()
  const latest = timeline.filter(({ channelId }) => {
    if (seen.has(channelId)) return false

    seen.add(channelId)

    return true
  })

  return latest.slice(0, ACTIVITY_LENGTH * 2)
}

/**
 * アクティビティの一覧を取得して新着・編集・削除を随時反映
 *
 * 再取得中に届いた変更は表示中の一覧と取得結果の両方に反映して巻き戻りを防止
 */
const useActivityStream = () => {
  const { activityMode: mode } = useBrowserSettings()
  const { isChannelSubscribed } = useSubscriptionStore()
  const { channelsMap, waitForAvailable: waitForChannels } = useChannelsStore()
  const timeline = shallowRef<ActivityTimelineMessage[]>([])
  const requests = createRefreshController({
    createBuffer: () => new Array<Change>(),
    load: async isCurrent => {
      await waitForChannels()
      if (!isCurrent()) return

      const { all, perChannel } = mode.value
      const { data } = await apis.getActivityTimeline(
        ACTIVITY_LENGTH,
        all,
        perChannel
      )
      return { data, perChannel }
    },
    apply: (response, changes) => {
      if (!response) return

      timeline.value = buildTimeline(
        response.data,
        changes,
        response.perChannel
      )
    }
  })

  const fetch = async () => {
    try {
      await requests.restart()
    } catch {
      // 再取得に失敗した場合も受信済みの変更を維持
    }
  }

  const update = (change: Change) => {
    requests.buffer?.push(change)
    timeline.value = buildTimeline(
      timeline.value,
      [change],
      mode.value.perChannel
    )
  }

  const subscribe = () => setTimelineStreamingState(mode.value.all)
  onMounted(fetch)
  onActivated(subscribe)
  watch(() => mode.value.all, subscribe)
  watch(mode, fetch, { deep: true })

  useMittListener(messageMitt, 'addMessage', ({ message }) => {
    if (!channelsMap.value.has(message.channelId)) return
    if (!mode.value.all && !isChannelSubscribed(message.channelId)) return

    update({ type: 'add', message })
  })

  useMittListener(messageMitt, 'updateMessage', message => {
    if (!channelsMap.value.has(message.channelId)) return

    update({ type: 'edit', message })
  })

  useMittListener(messageMitt, 'deleteMessage', id =>
    update({ type: 'delete', id })
  )

  useMittListener(wsListener, 'ready', () => {
    subscribe()
    void fetch()
  })

  const reset = () => {
    requests.reset()
    timeline.value = []
  }

  useMittListener(wsListener, 'reset', reset)
  onScopeDispose(reset)

  return { timeline }
}

export default useActivityStream
