import apis from '/@/lib/apis'
import { createKeyedRequests } from '/@/lib/basic/keyedRequests'
import { channelIdToPathString } from '/@/lib/channel'
import { type NormalizedChannel, rootChannelId } from '/@/lib/channelTree'
import type { ChannelId } from '/@/types/entity-ids'

import { normalizeChannel, wouldCreateCycle } from './channelHierarchy'
import { entityMitt } from './mitt'

const fetchChannel = async (id: ChannelId) => {
  const { data } = await apis.getChannel(id)
  return normalizeChannel(data)
}

type ChannelUpdatesOptions = {
  channels: () => Map<ChannelId, NormalizedChannel>
  setChannel: (channel: NormalizedChannel, source: ChannelId) => void
  reload: () => Promise<void>
}

/**
 * チャンネルの追加や変更を取得して親子関係と表示パスを更新
 *
 * 作成操作と WS 通知が重なる場合は `add` で同じ ID の取得を共有
 * 改名や移動の通知には `update` で最新の情報を取得
 */
export const createChannelUpdates = ({
  channels,
  setChannel,
  reload
}: ChannelUpdatesOptions) => {
  const parents = createKeyedRequests({ load: fetchChannel })

  const previousState = (id: ChannelId, map = channels()) => ({
    oldChannel: map.get(id),
    oldPath: channelIdToPathString(id, map)
  })

  const notify = (
    id: ChannelId,
    { oldChannel, oldPath }: ReturnType<typeof previousState>
  ) => {
    const newChannel = channels().get(id)
    if (!newChannel) return

    if (oldChannel) {
      entityMitt.emit('updateChannel', { oldChannel, newChannel, oldPath })
    } else {
      entityMitt.emit('addChannel', newChannel)
    }
  }

  const requests = createKeyedRequests<ChannelId, void>({
    load: async (id, isCurrent) => {
      let channel: NormalizedChannel
      let parent: NormalizedChannel | undefined

      try {
        channel = await fetchChannel(id)
        if (!isCurrent()) return

        const { parentId } = channel
        if (parentId !== rootChannelId && !channels().has(parentId)) {
          parent = await parents.get(parentId)
          if (!isCurrent() || !parent) return
        }
      } catch {
        if (!isCurrent()) return

        // 投稿や未読の判定に古い通知設定を使わないよう一覧の再取得まで更新中とする
        return reload()
      }

      if (wouldCreateCycle(channel, parent, channels())) return reload()

      if (parent && !channels().has(parent.id)) setChannel(parent, id)

      const previous = previousState(id)
      setChannel(channel, id)
      notify(id, previous)
    }
  })

  const capturePending = () => {
    const earlier = requests.capturePending()
    const previous = channels()

    return {
      includes: earlier.includes,
      supersede: () =>
        earlier.forEach(id => {
          requests.invalidate(id)
          notify(id, previousState(id, previous))
        })
    }
  }

  const remove = (id: ChannelId) => {
    requests.invalidate(id)
    parents.invalidate(id)
  }

  const clear = () => {
    requests.clear()
    parents.clear()
  }

  return {
    add: requests.get,
    update: requests.refresh,
    isUpdating: requests.has,
    waitForPending: requests.waitForPending,
    /**
     * 一覧の取得開始時に進行中のチャンネル更新を記録
     *
     * 一覧の反映後に `supersede` を呼ぶと保留中の更新を新しい一覧の内容で通知
     */
    capturePending,
    remove,
    clear
  }
}
