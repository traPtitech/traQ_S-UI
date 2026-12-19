import {
  getSuppressedFileModalIdOnPopstate,
  goBackUntilModalDepthDecreases,
  resolveModalStateOnPopstate
} from '/@/store/ui/modal/history'
import type { ModalState } from '/@/store/ui/modal/states'

const fileModal = {
  type: 'file',
  id: 'file-id',
  relatedRoute: 'File'
} as ModalState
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

describe('getSuppressedFileModalIdOnPopstate', () => {
  test('抑制されたファイルモーダルのIDを返す', () => {
    expect(getSuppressedFileModalIdOnPopstate([], [fileModal])).toBe('file-id')
    expect(getSuppressedFileModalIdOnPopstate([], [fileModal, userModal])).toBe(
      'file-id'
    )
  })

  test('既に開いている親のファイルモーダルは対象にしない', () => {
    expect(
      getSuppressedFileModalIdOnPopstate([fileModal], [fileModal, userModal])
    ).toBeNull()
  })

  test('抑制されない遷移ではnullを返す', () => {
    expect(getSuppressedFileModalIdOnPopstate([fileModal], [])).toBeNull()
    expect(getSuppressedFileModalIdOnPopstate([], [userModal])).toBeNull()
    expect(getSuppressedFileModalIdOnPopstate([], undefined)).toBeNull()
  })
})

describe('goBackUntilModalDepthDecreases', () => {
  test('同じ深さのエントリが隣り合っていても深さが減るまで戻る', async () => {
    const depths = [1, 1, 0]
    let index = 0
    await goBackUntilModalDepthDecreases(
      () => depths[index] ?? 0,
      async () => {
        index++
      }
    )
    expect(index).toBe(2)
  })

  test('モーダルが開いていなければ戻らない', async () => {
    const goBack = vi.fn(async () => undefined)
    await goBackUntilModalDepthDecreases(() => 0, goBack)
    expect(goBack).not.toHaveBeenCalled()
  })
})

/**
 * modalストアのpopstate処理と、ファイルルート監視
 * （useRouteWatcherのonRouteChangedToFile）の連携を再現する。
 */
const createModalHistorySimulation = (
  initialEntry: { route: 'channel' | 'file'; modalState: ModalState[] },
  isOnInitialModalRoute = false
) => {
  const entries = [initialEntry]
  let index = 0
  let modalState: ModalState[] = []
  let suppressedFileModalId: string | null = null

  const onRouteChangedToFile = () => {
    const isSuppressed = suppressedFileModalId === 'file-id'
    suppressedFileModalId = null
    if (!isSuppressed) {
      // replaceModal相当
      const entry = entries[index]
      if (entry) {
        entry.modalState = [...modalState.slice(0, -1), fileModal]
        modalState = entry.modalState
      }
    }
  }

  const onRouteChanged = () => {
    if (entries[index]?.route === 'file') {
      onRouteChangedToFile()
    } else {
      suppressedFileModalId = null
    }
  }

  const popstateTo = (nextIndex: number) => {
    index = nextIndex
    const entry = entries[index]
    if (!entry) throw new Error('history entry not found')
    suppressedFileModalId = getSuppressedFileModalIdOnPopstate(
      modalState,
      entry.modalState
    )
    const resolved = resolveModalStateOnPopstate(modalState, entry.modalState)
    modalState = resolved
    if (resolved !== entry.modalState) {
      // 履歴側への書き戻し
      entry.modalState = resolved
    }
    onRouteChanged()
  }

  const popModal = async () => {
    await goBackUntilModalDepthDecreases(
      () => modalState.length,
      async () => popstateTo(index - 1)
    )
  }

  const clearModal = async () => {
    while (modalState.length > 0) {
      if (isOnInitialModalRoute && modalState.length === 1) {
        // closeModal相当: これ以上戻らずに閉じる
        modalState = []
        const entry = entries[index]
        if (entry) entry.modalState = []
        break
      }
      await popModal()
    }
  }

  return {
    get modalState() {
      return modalState
    },
    get index() {
      return index
    },
    /** 画像リンクの明示的なクリック */
    clickFileLink: () => {
      entries.splice(index + 1)
      entries.push({ route: 'file', modalState: [] })
      index++
      onRouteChangedToFile()
    },
    /** ファイルURLの直接表示 */
    openFileRouteDirectly: () => {
      onRouteChangedToFile()
    },
    pushUserModal: () => {
      suppressedFileModalId = null
      entries.splice(index + 1)
      const entry = entries[index]
      if (!entry) throw new Error('history entry not found')
      entries.push({
        route: entry.route,
        modalState: [...modalState, userModal]
      })
      index++
      modalState = entries[index]?.modalState ?? []
    },
    back: () => popstateTo(index - 1),
    forward: () => popstateTo(index + 1),
    clearModal
  }
}

describe('ファイルルートを含む履歴遷移', () => {
  test('クリックで開き、「戻る」で閉じ、「進む」でも開き直さない', () => {
    const sim = createModalHistorySimulation({
      route: 'channel',
      modalState: []
    })

    sim.clickFileLink()
    expect(sim.modalState).toEqual([fileModal])

    sim.back()
    expect(sim.modalState).toEqual([])

    // ファイルルートへ「進む」でも、ルート監視が開き直さない
    sim.forward()
    expect(sim.modalState).toEqual([])

    // 明示的にクリックし直せば開く
    sim.back()
    sim.clickFileLink()
    expect(sim.modalState).toEqual([fileModal])
  })

  test('ファイルURLの直接表示では開く', () => {
    const sim = createModalHistorySimulation(
      { route: 'file', modalState: [] },
      true
    )
    sim.openFileRouteDirectly()
    expect(sim.modalState).toEqual([fileModal])
  })

  test('入れ子を「戻る」→「進む」した後のcloseで一度に閉じる', async () => {
    const sim = createModalHistorySimulation({
      route: 'channel',
      modalState: []
    })

    sim.clickFileLink()
    sim.pushUserModal()
    expect(sim.modalState).toEqual([fileModal, userModal])

    sim.back()
    expect(sim.modalState).toEqual([fileModal])

    // 「進む」は抑制され、[file]のエントリが隣り合う
    sim.forward()
    expect(sim.modalState).toEqual([fileModal])

    await sim.clearModal()
    expect(sim.modalState).toEqual([])
    expect(sim.index).toBe(0)
  })

  test('初期表示のファイルルートでは戻り過ぎずに閉じる', async () => {
    const sim = createModalHistorySimulation(
      { route: 'file', modalState: [] },
      true
    )

    sim.openFileRouteDirectly()
    sim.pushUserModal()
    sim.back()
    expect(sim.modalState).toEqual([fileModal])

    // 「進む」は抑制され、[file]のエントリが隣り合う
    sim.forward()
    expect(sim.modalState).toEqual([fileModal])

    await sim.clearModal()
    expect(sim.modalState).toEqual([])
    // 初期エントリより前へは戻っていない
    expect(sim.index).toBeGreaterThanOrEqual(0)
  })
})
