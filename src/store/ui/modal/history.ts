import type { ModalState } from '/@/store/ui/modal/states'

/**
 * `popstate`で復元するモーダル状態を決める。
 *
 * 「戻る」で閉じたモーダルが「進む」で再び開かないよう、
 * 履歴側のモーダルが現在のものより深い場合は復元しない。
 * モーダルを閉じる方向（浅くなる・同等）の遷移はそのまま同期する。
 */
export const resolveModalStateOnPopstate = (
  current: ModalState[],
  incoming: ModalState[] | undefined
): ModalState[] => {
  const next = incoming ?? []
  return next.length > current.length ? current : next
}
