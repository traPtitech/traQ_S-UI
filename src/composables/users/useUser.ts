import { computed, watch } from 'vue'

import { useUsersStore } from '/@/store/entities/users'
import type { UserId } from '/@/types/entity-ids'

/**
 * 表示対象のユーザーを参照し一覧に含まれない場合は個別に取得
 *
 * 一覧の取得失敗時に投稿者ごとのリクエストが集中するのを防ぐため
 * 初回の一覧取得が成功するまでキャッシュを利用
 */
export const useUser = (getId: () => UserId) => {
  const { usersMap, available, ensureUser } = useUsersStore()
  const user = computed(() => usersMap.value.get(getId()))

  watch(
    [getId, available],
    ([id, ready]) => {
      if (!ready || !id || user.value) return

      void ensureUser(id).catch(() => undefined)
    },
    { immediate: true }
  )

  return user
}
