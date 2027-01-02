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
  const channels = useChannelsStore()
  const required = [channels, useUsersStore(), useGroupsStore()]
  const stamps = useStampsStore()
  const picker = [
    useStampHistory(),
    useStampRecommendations(),
    useStampPalettesStore()
  ]

  provide(postPreparationKey, {
    hasFailed: needsStamps =>
      required.some(isFailed) || (needsStamps && isFailed(stamps)),
    retry: retryFailed
  })

  return { channels, posting: [...required, stamps], picker }
}
