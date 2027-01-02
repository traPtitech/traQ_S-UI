import { type Ref, onScopeDispose } from 'vue'

import { createKeyedRequests } from '/@/lib/basic/keyedRequests'
import { arrayToMap } from '/@/lib/basic/map'

import { useResource } from './useResource'
import type { ResourceEventOptions } from './useResourceEvents'

type CollectionOptions<Id, Entity, Detail> = Pick<
  ResourceEventOptions,
  'refreshOn'
> & {
  entities: Ref<Map<Id, Entity>>
  loadAll: () => Promise<readonly Entity[]>
  loadOne: (id: Id) => Promise<Detail>
  onDetail?: (value: Detail) => void
  onReplace?: () => void
  onUpsert?: (value: Entity) => void
  onRemove?: (id: Id) => void
  onClear?: () => void
}

/**
 * 一覧と ID ごとの取得結果を同じ Map に反映
 *
 * 一覧の取得開始後に届いた変更を応答に重ねて古い状態への巻き戻りを防ぐ
 */
export const useEntityCollection = <
  Id,
  Entity extends { id: Id },
  Detail extends Entity
>(
  options: CollectionOptions<Id, Entity, Detail>
) => {
  const { entities } = options
  const details = createKeyedRequests<Id, Detail>({
    load: options.loadOne,
    onSuccess: value => {
      options.onDetail?.(value)
      if (resource.buffer?.earlier.includes(value.id)) {
        store(value)
      } else {
        upsert(value)
      }
    }
  })

  const waiting = createKeyedRequests<Id, Entity | undefined>({
    load: async (id, isCurrent) => {
      await resource.waitForAttempt()
      if (!isCurrent()) return

      return entities.value.get(id) ?? details.get(id)
    }
  })

  const cancelLookups = () => {
    details.clear()
    waiting.clear()
  }

  onScopeDispose(cancelLookups)

  const resource = useResource({
    refreshOn: options.refreshOn,
    load: options.loadAll,
    createBuffer: () => ({
      earlier: details.capturePending(),
      records: new Map<Id, Entity | undefined>()
    }),
    apply: (data, { earlier, records }) => {
      const next = arrayToMap(data, 'id')

      for (const [id, value] of records) {
        if (value) next.set(id, value)
        else next.delete(id)
      }

      entities.value = next
      // 一覧より古い個別取得を待つ呼び出し元にも最新の詳細を返すため再取得
      earlier.forEach(details.refresh)
      options.onReplace?.()
    },
    clear: () => {
      cancelLookups()
      entities.value = new Map()
      options.onClear?.()
    }
  })

  const store = (entity: Entity) => {
    entities.value.set(entity.id, entity)
    options.onUpsert?.(entity)
  }

  const upsert = (entity: Entity) => {
    resource.buffer?.records.set(entity.id, entity)
    store(entity)
  }

  const remove = (id: Id) => {
    waiting.invalidate(id)
    details.invalidate(id)
    resource.buffer?.records.set(id, undefined)
    entities.value.delete(id)
    options.onRemove?.(id)
  }

  const ensureOne = async (id: Id) => {
    const cached = entities.value.get(id)
    if (cached) return cached

    return resource.available.value ? details.get(id) : waiting.get(id)
  }

  const onChanged = (id: Id) => {
    const syncing = !!resource.buffer
    void details.refresh(id).catch(error => {
      if (syncing) {
        // eslint-disable-next-line no-console
        void resource.refreshAfterChange().catch(console.error)

        return
      }

      // eslint-disable-next-line no-console
      console.error(error)
    })
  }

  return {
    ensure: resource.ensure,
    refresh: resource.refresh,
    available: resource.available,
    waitForAvailable: resource.waitForAvailable,
    /**
     * キャッシュを優先して指定した ID のデータを取得
     *
     * 未登録の ID は初回一覧を待ってから不足分だけ個別に取得
     * 一覧の取得は呼び出し側で `ensure` などを使って開始
     */
    ensureOne,
    /** キャッシュ更新のため個別に取得し同じ ID の取得が進行中なら合流 */
    refreshOne: details.get,
    isFetching: details.has,
    upsert,
    remove,
    /** 変更通知を受けた ID の取得を新しいリクエストに切り替え */
    onChanged
  }
}
