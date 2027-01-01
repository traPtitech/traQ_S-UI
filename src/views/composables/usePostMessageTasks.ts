import { provide } from 'vue'

import { postPreparationKey } from '/@/composables/messageInputState/postPreparation'
import { useStampHistory } from '/@/store/domain/stampHistory'
import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useStampPalettesStore } from '/@/store/entities/stampPalettes'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

import type { useStartupTasks } from './useStartupTasks'

/** 通常の投稿画面と共有画面で使う初期取得を投稿用とスタンプピッカー用に分ける */
export const usePostMessageTasks = ({
  isFailed,
  retryFailed
}: ReturnType<typeof useStartupTasks>) => {
  const { ensureUsers, refreshUsers } = useUsersStore()
  const { ensureUserGroups, refreshUserGroups } = useGroupsStore()
  const { ensureChannels, refreshChannels } = useChannelsStore()
  const { ensureStamps, refreshStamps } = useStampsStore()
  const { ensureStampPalettes, refreshStampPalettes } = useStampPalettesStore()
  const { ensureStampHistory, refreshStampHistory } = useStampHistory()
  const { ensureStampRecommendations, refreshStampRecommendations } =
    useStampRecommendations()

  const channels = { start: ensureChannels, retry: refreshChannels }
  const required = [
    channels,
    { start: ensureUsers, retry: refreshUsers },
    { start: ensureUserGroups, retry: refreshUserGroups }
  ]
  const stamps = { start: ensureStamps, retry: refreshStamps }
  const picker = [
    { start: ensureStampHistory, retry: refreshStampHistory },
    { start: ensureStampRecommendations, retry: refreshStampRecommendations },
    { start: ensureStampPalettes, retry: refreshStampPalettes }
  ]

  provide(postPreparationKey, {
    hasFailed: needsStamps =>
      required.some(isFailed) || (needsStamps && isFailed(stamps)),
    retry: retryFailed
  })

  return { channels, posting: [...required, stamps], picker }
}
