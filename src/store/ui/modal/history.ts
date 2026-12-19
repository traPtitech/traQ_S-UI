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

/**
 * `popstate`で復元が抑制されたファイルモーダルのIDを返す。
 *
 * ファイルルートへの履歴遷移では、ルート監視側が無条件に
 * ファイルモーダルを開き直してしまうため、抑制されたことを
 * そちらへ引き継ぐ必要がある。現在の深さより深い部分にある
 * ファイルモーダルだけが対象で、既に開いている親のファイル
 * モーダル（例: `[file]`から`[file, user]`への「進む」）は含まない。
 */
export const getSuppressedFileModalIdOnPopstate = (
  current: ModalState[],
  incoming: ModalState[] | undefined
): string | null => {
  if (!incoming || incoming.length <= current.length) {
    return null
  }
  const suppressedFileModal = incoming
    .slice(current.length)
    .find(state => state.type === 'file')
  return suppressedFileModal?.type === 'file' ? suppressedFileModal.id : null
}

/**
 * モーダルの深さが減るまで履歴を戻る。
 *
 * 抑制された遷移の書き戻しにより、同じ深さのモーダル状態を持つ
 * 履歴エントリが隣り合うことがある。そのため「1回戻れば1段閉じる」
 * とは限らず、深さが実際に減るまで戻り続ける必要がある。
 */
export const goBackUntilModalDepthDecreases = async (
  getModalDepth: () => number,
  goBack: () => Promise<void>
) => {
  const initialDepth = getModalDepth()
  if (initialDepth === 0) {
    return
  }
  while (getModalDepth() >= initialDepth) {
    await goBack()
  }
}
