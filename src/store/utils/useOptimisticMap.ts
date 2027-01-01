import { computed, shallowReactive, shallowRef } from 'vue'

type Save<Value> = (value: Value) => Promise<void>
type Edit<Value> = { value: Value; save?: Save<Value> }
type Mutation<Value> =
  | { status: 'pending'; value: Value }
  | { status: 'saving'; request: Edit<Value>; next?: Edit<Value> }

type Options<Key, Value> = {
  onSaved: (key: Key, value: Value) => void
  /** 後続の編集がなくなり、保存またはロールバックが完了した時点で呼ぶ */
  onSettled?: (key: Key) => void
}

/**
 * キーごとの編集を保存前に表示へ反映する Map
 *
 * `update` で表示を更新し、`commit` でキーごとに保存を直列化
 * 保存失敗時は次の編集があればその値を優先し、なければ最新の確定値に戻す
 */
export const useOptimisticMap = <Key, Value>({
  onSaved,
  onSettled
}: Options<Key, Value>) => {
  const confirmed = shallowRef(shallowReactive(new Map<Key, Value>()))
  const mutations = shallowReactive(new Map<Key, Mutation<Value>>())

  const visible = (state: Mutation<Value>) =>
    state.status === 'pending'
      ? state.value
      : (state.next ?? state.request).value

  const get = (key: Key) => {
    const state = mutations.get(key)
    return state ? visible(state) : confirmed.value.get(key)
  }

  const values = computed(() => {
    if (!mutations.size) return confirmed.value

    const next = new Map(confirmed.value)
    for (const [key, state] of mutations) next.set(key, visible(state))

    return next
  })

  const replaceConfirmed = (data: Map<Key, Value>) => {
    confirmed.value = shallowReactive(data)
  }

  const update = (key: Key, value: Value) => {
    const current = mutations.get(key)
    if (current?.status === 'saving') {
      mutations.set(key, { ...current, next: { value } })
    } else {
      mutations.set(key, { status: 'pending', value })
    }
  }

  const finish = (key: Key, next?: Edit<Value>) => {
    if (!next) {
      mutations.delete(key)
      onSettled?.(key)

      return
    }

    mutations.set(key, { status: 'pending', value: next.value })
    if (next.save) void commit(key, next.save)
  }

  const commit = async (key: Key, save: Save<Value>): Promise<void> => {
    const state = mutations.get(key)
    if (!state) return

    if (state.status === 'saving') {
      if (state.next) state.next.save = save

      return
    }

    const request = { value: state.value }
    mutations.set(key, { status: 'saving', request })

    try {
      await save(request.value)
      const active = mutations.get(key)
      if (active?.status !== 'saving' || active.request !== request) return

      confirmed.value.set(key, request.value)
      onSaved(key, request.value)
    } catch {
      // 保存中に同期された値も反映できるように確定値を維持
    } finally {
      const active = mutations.get(key)
      if (active?.status === 'saving' && active.request === request) {
        finish(key, active.next)
      }
    }
  }

  const clear = () => {
    mutations.clear()
    confirmed.value.clear()
  }

  return {
    values,
    get,
    isPending: (key: Key) => mutations.has(key),
    replaceConfirmed,
    update,
    /**
     * 指定したキーの最新の編集を保存
     *
     * 同じキーの保存中は次の保存を予約した時点で Promise が解決
     * 保存の成功は `onSaved` で確認
     */
    commit,
    clear
  }
}
