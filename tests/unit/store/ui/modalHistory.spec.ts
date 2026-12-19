import { resolveModalStateOnPopstate } from '/@/store/ui/modal/history'
import type { ModalState } from '/@/store/ui/modal/states'

const fileModal = { type: 'file', id: 'file-id' } as ModalState
const userModal = { type: 'user', id: 'user-id' } as ModalState

describe('resolveModalStateOnPopstate', () => {
  test('「戻る」でモーダルが閉じる', () => {
    expect(resolveModalStateOnPopstate([fileModal], [])).toEqual([])
    expect(resolveModalStateOnPopstate([fileModal], undefined)).toEqual([])
  })

  test('「進む」で閉じたモーダルが再び開かない', () => {
    expect(resolveModalStateOnPopstate([], [fileModal])).toEqual([])
  })

  test('入れ子のモーダルから「戻る」で一段浅くなる', () => {
    expect(
      resolveModalStateOnPopstate([fileModal, userModal], [fileModal])
    ).toEqual([fileModal])
  })

  test('入れ子のモーダルへ「進む」でも深くならない', () => {
    expect(
      resolveModalStateOnPopstate([fileModal], [fileModal, userModal])
    ).toEqual([fileModal])
  })

  test('同じ深さの遷移は履歴側に同期する', () => {
    expect(resolveModalStateOnPopstate([fileModal], [userModal])).toEqual([
      userModal
    ])
  })
})
