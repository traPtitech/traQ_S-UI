import { createApp, defineComponent, h, isReactive, nextTick, watch } from 'vue'

import { createPinia, setActivePinia } from 'pinia'

import useFileLink from '/@/composables/files/useFileLink'
import router, {
  RouteName,
  constructFileModalLocation,
  getFileQueryId,
  isFileModalPushed,
  isFileModalRoute,
  openFileModal
} from '/@/router'
import { useModalStore } from '/@/store/ui/modal'

// ルートの遅延ロードで画面全体を読み込まないようにする
vi.mock('/@/views/MainPage.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/views/SettingsPage.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/views/ShareTargetPage.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/views/AuthPage.vue', () => ({
  default: { render: () => null }
}))
vi.mock('/@/views/NotFoundPage.vue', () => ({
  default: { render: () => null }
}))

const fileId = '11111111-1111-4111-8111-111111111111'
const otherFileId = '22222222-2222-4222-8222-222222222222'
const channelPath = '/channels/general'

const mountFileLink = () => {
  let link: ReturnType<typeof useFileLink> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        link = useFileLink({ fileId })
        return () => h('div')
      }
    })
  )
  app.use(router)
  app.mount(document.createElement('div'))
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  return { app, link: link! }
}

/**
 * 固定時間待ちではなく、条件が満たされるまで待つ。
 * CIの負荷で履歴遷移やルーターの処理が遅れても安定する。
 */
const waitForExpectation = (assertion: () => void) =>
  vi.waitFor(assertion, { timeout: 5000, interval: 10 })

/**
 * 履歴遷移 (戻る/進む/Escape) を実行し、popstateが発火するまで待つ。
 * 「戻る」捕捉時は元の位置へ戻るpopstateも続くため、
 * 呼び出し側でURLが戻ることまで条件待ちする。
 */
const traverseHistory = async (action: () => void) => {
  const popped = new Promise<void>(resolve => {
    window.addEventListener('popstate', () => resolve(), { once: true })
  })
  action()
  await popped
  await nextTick()
}

/**
 * 実際のルーター (guard含む) とモーダルストア、ブラウザ履歴を使い、
 * `?file={UUID}` によるファイルモーダル表示を検証する。
 * `file` クエリからストアへの同期は useRouteWatcher と同じ形で行う。
 */
describe('ファイルモーダル (?file=クエリ)', () => {
  setActivePinia(createPinia())
  const modalStore = useModalStore()

  // useRouteWatcher の activeFileQuery と同じく、
  // ファイルモーダルを表示するルートでのみ同期する
  watch(
    () =>
      isFileModalRoute(router.currentRoute.value.name)
        ? getFileQueryId(router.currentRoute.value.query)
        : undefined,
    id => modalStore.syncFileModal(id),
    { immediate: true }
  )

  /** pushで開いて閉じた後は「進む」で従来どおり再び開くこと */
  const expectForwardReopens = async (id: string = fileId) => {
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.query['file']).toBe(id)
      expect(modalStore.currentState.value).toEqual({ type: 'file', id })
    })
  }

  /** 現在の画面の上でファイルモーダルを開く (実経路) */
  const openFile = (id: string = fileId) =>
    openFileModal(router, router.currentRoute.value, id)

  beforeEach(async () => {
    await router.push(channelPath).catch(() => undefined)
    modalStore.clearModalState()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('保持すべきforwardがある場合はreplaceで開き、「戻る」で前の画面へ移動せず閉じる', async () => {
    // 「戻る」先と保持すべき「進む」先 (random) を用意する
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
    const historyLength = window.history.length
    const historyPosition = window.history.state.position as number
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    // 新しい履歴エントリは積まれず、pushの目印も付かない
    expect(window.history.length).toBe(historyLength)
    expect(window.history.state.position).toBe(historyPosition)
    expect(isFileModalPushed()).toBe(false)

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      // 前の画面へは移動せず、同じ画面のままモーダルだけ閉じる
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 保持された「進む」先へ移動できる
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('forwardがない場合はpushで開き、「戻る」で閉じて「進む」で再び開く', async () => {
    await router.push('/channels/prev')
    await router.push(channelPath)
    const historyPosition = window.history.state.position as number
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 閉じた後の「進む」では従来どおり再び開く
    await expectForwardReopens()
  })

  test('forwardが?file=付きの場合はpushで開く', async () => {
    // 1回目の画像を閉じた直後など、「進む」先が?file=付きの状態
    window.history.replaceState(
      {
        ...window.history.state,
        back: '/channels/prev',
        forward: `${channelPath}?file=${fileId}`
      },
      ''
    )
    const historyPosition = window.history.state.position as number
    await openFile(otherFileId)
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: otherFileId
      })
    })
    // 古い?file=エントリをpushで上書きし、「戻る」で閉じられる
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('「戻る」先がない場合はforwardがあってもpushで開く', async () => {
    window.history.replaceState(
      {
        ...window.history.state,
        back: null,
        forward: '/channels/random'
      },
      ''
    )
    const historyPosition = window.history.state.position as number
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('開閉してもforward historyが保持され、「進む」で元の画面へ移動できる', async () => {
    // B (general) から A (random) へ移動し、「戻る」で B へ戻る
    // (Bの前にもエントリがある状態にする)
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })

    // B で画像を開いて閉じる (UI操作での閉じ方)
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    await modalStore.clearModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 「進む」で A へ移動できる (forward historyが破棄されていない)
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 「戻る」で B へ戻ってもモーダルは再表示されない
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 同じ画像をクリックし直した場合は開ける
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })

    // 「戻る」で閉じた場合もforward historyは保持される
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('別ファイルへの切り替えでもforward historyが保持される', async () => {
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })

    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    await openFile(otherFileId)
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: otherFileId
      })
    })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
    })
  })

  test('後続エントリから「戻る」で?file=へ戻ると開き、もう一度「戻る」で閉じる', async () => {
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    // モーダルを開いたまま別のチャンネルへ移動する (リンククリック相当)
    await router.push('/channels/random')
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toBeUndefined()
    })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.query['file']).toBe(fileId)
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // pushで開いた?file=エントリへ「進む」と再び開く
    await expectForwardReopens()

    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('ファイルモーダル上の入れ子モーダルへは「進む」で戻れる', async () => {
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    expect(modalStore.currentState.value?.type).toBe('user')

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })

    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('user')
    })

    // 入れ子を閉じた後の「戻る」ではファイルモーダルだけが閉じる
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('入れ子モーダルの上で開いて「戻る」ではファイルだけ閉じる', async () => {
    // 他モーダルが開いている場合は、保持すべきforwardがあっても
    // pushで開き、positionが進む
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    const historyPosition = window.history.state.position as number
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      // 下の入れ子モーダルは残る
      expect(modalStore.currentState.value?.type).toBe('user')
    })

    // forward側に残った?file=付きエントリへ「進む」と再び開く
    await expectForwardReopens()

    // 「戻る」で入れ子モーダルへ戻り、閉じても前のチャンネルへ
    // 移動しない (下の履歴エントリが汚染されていない)
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value?.type).toBe('user')
    })
    await modalStore.clearModal()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toBeUndefined()
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
  })

  test('入れ子モーダルの上で開いてUI操作で閉じると入れ子モーダルへ戻る', async () => {
    await router.push('/channels/prev')
    await router.push(channelPath)
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
      expect(isFileModalPushed()).toBe(true)
    })

    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value?.type).toBe('user')
    })

    await modalStore.clearModal()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toBeUndefined()
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
  })

  test('前後の履歴がない場合はpushで開き、「戻る」とUI操作で閉じる', async () => {
    // 新規タブ / PWA起動直後 / 外部サイト遷移直後を再現する
    // (Vue Routerのhistory.stateのback/forwardがどちらもnull)
    window.history.replaceState(
      { ...window.history.state, back: null, forward: null },
      ''
    )
    const historyPosition = window.history.state.position as number
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    // 「戻る」で閉じられるよう履歴エントリが積まれる
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    // 別ファイルへの切り替えはreplaceのままで目印を引き継ぐ
    await openFile(otherFileId)
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: otherFileId
      })
    })
    expect(window.history.state.position).toBe(historyPosition + 1)
    expect(isFileModalPushed()).toBe(true)

    // 「戻る」で前の画面へ移動せず閉じる
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 2回目の閲覧でもpushで開き、「戻る」で閉じられる
    // (forwardに残った?file=を保持すべきforwardとみなさない)
    const secondPosition = window.history.state.position as number
    await openFile(fileId)
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
    expect(window.history.state.position).toBe(secondPosition + 1)
    expect(isFileModalPushed()).toBe(true)
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 閉じた後の「進む」では従来どおり再び開く
    await expectForwardReopens()
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // UI操作 (popOrCloseModal) でも履歴を戻って閉じる
    window.history.replaceState(
      { ...window.history.state, back: null, forward: null },
      ''
    )
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
      expect(isFileModalPushed()).toBe(true)
    })
    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
    await expectForwardReopens()
  })

  test('非ファイルルートへのreplaceでfileModalPushedが残留しない', async () => {
    // pushで開いたエントリから、?file=のないルートへ
    // router.replaceが走る場合 (存在しないファイルの
    // /files/:idへのreplaceやチャンネル移動時のreplace等)
    window.history.replaceState(
      { ...window.history.state, back: null, forward: null },
      ''
    )
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
      expect(isFileModalPushed()).toBe(true)
    })
    await router.replace('/channels/random')
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })
    expect(isFileModalPushed()).toBe(false)
    // deleteではなくfalseで上書きし、Vue Router内部のhistoryStateから復活させない
    expect(window.history.state.fileModalPushed).toBe(false)

    // その後replaceで開いた場合はpush扱いにならず、
    // UI操作で閉じても前の画面へ移動しない
    await router.push('/channels/prev')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
    })
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    expect(isFileModalPushed()).toBe(false)
    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('「戻る」捕捉中に別ナビが割り込んでも次の「戻る」で閉じる', async () => {
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })

    // 「戻る」捕捉 (復帰待ち登録) の直後に別のナビゲーションを
    // 割り込ませ、競合する遷移をキャンセルさせる
    let delaySlowRoute = true
    const removeGuard = router.beforeEach(to => {
      if (delaySlowRoute && to.query['slow'] !== undefined) {
        delaySlowRoute = false
        return new Promise<boolean>(resolve =>
          setTimeout(() => resolve(true), 50)
        )
      }
      return true
    })
    try {
      // popstate配送とguardの捕捉 (復帰待ち登録) を待ってから割り込む
      await traverseHistory(() => window.history.back())
      // 同じURLへのforce遷移なら「戻る」捕捉に引っかからずに割り込める
      const slowNavigation = router
        .push({
          path: channelPath,
          query: { file: fileId, slow: '1' },
          force: true
        })
        .catch(() => undefined)
      await router
        .push({ path: channelPath, query: { file: fileId }, force: true })
        .catch(() => undefined)
      await slowNavigation
    } finally {
      removeGuard()
    }
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })

    // 復帰待ちが残っていなければ、次の「戻る」で閉じられる
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('Escapeキーで履歴を戻らずに閉じる', async () => {
    // replaceで開いた状態にする
    await router.push('/channels/prev')
    await router.push(channelPath)
    await router.push('/channels/random')
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })
    await openFile()
    await waitForExpectation(() => {
      expect(modalStore.shouldShowModal.value).toBe(true)
      expect(isFileModalPushed()).toBe(false)
    })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('直接開いた場合はcloseModalでパスと他クエリを維持して閉じる', async () => {
    await router.push({
      path: '/clip-folders/folder-id',
      query: { message: 'message-id', file: fileId }
    })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })

    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe('/clip-folders/folder-id')
      expect(router.currentRoute.value.query).toEqual({
        message: 'message-id'
      })
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('直接開いて入れ子モーダルを経て閉じた後は「進む」で入れ子モーダルへ戻る', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    modalStore.pushModal({ type: 'user', id: 'user-id' })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })

    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })

    // 「進む」で、ファイルモーダルの上に入れ子モーダルが
    // 乗った状態へ戻る
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.query['file']).toBe(fileId)
      expect(modalStore.currentState.value?.type).toBe('user')
      expect(window.history.state.modalState).toEqual([
        { type: 'file', id: fileId },
        { type: 'user', id: 'user-id' }
      ])
    })
  })

  test('clearModal完了直後に遷移しても?file=が残らない', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    modalStore.pushModal({ type: 'user', id: 'user-id' })

    // ユーザーモーダル内リンク (await clearModal() → router.push) 相当
    await modalStore.clearModal()
    await router.push('/channels/random')
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe('/channels/random')
      expect(modalStore.currentState.value).toBeUndefined()
    })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('ファイルモーダルを表示しないルートでは?file=付きでもモーダルを開かない', async () => {
    await router.push({ path: '/settings', query: { file: fileId } })
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe('/settings')
      // Settingsではモーダルを表示しない
      expect(modalStore.currentState.value).toBeUndefined()
    })

    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
    })

    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe('/settings')
      expect(router.currentRoute.value.query['file']).toBe(fileId)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('入れ子モーダル後にreplaceで?file=が落ちても同一positionの「戻る」で開く', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    // 同じpositionのエントリを積む
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    expect(modalStore.currentState.value?.type).toBe('user')

    // チャンネル移動イベント等で ?file= が落ちるreplaceを再現する
    await router.replace(channelPath)
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      // ファイルモーダルだけが外れ、入れ子モーダルは残る
      expect(modalStore.currentState.value?.type).toBe('user')
    })

    // 同一positionへの「戻る」は捕捉されず、
    // ファイルモーダルが開く
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(router.currentRoute.value.query['file']).toBe(fileId)
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
  })

  test('syncFileModalは既存モーダルの上に積み、別ファイルでは置き換える', () => {
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    modalStore.syncFileModal(fileId)
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    modalStore.syncFileModal(otherFileId)
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: otherFileId
    })

    modalStore.syncFileModal(undefined)
    expect(modalStore.currentState.value?.type).toBe('user')
  })

  test('syncFileModalはスタック下段のファイルモーダルを二重に積まない', () => {
    modalStore.syncFileModal(fileId)
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    modalStore.syncFileModal(otherFileId)

    expect(window.history.state.modalState).toEqual([
      { type: 'user', id: 'user-id' },
      { type: 'file', id: otherFileId }
    ])

    modalStore.syncFileModal(undefined)
    expect(modalStore.currentState.value?.type).toBe('user')
  })

  test('history.stateからmodalStateが消えたらsyncFileModalで書き戻す', () => {
    modalStore.syncFileModal(fileId)
    expect(window.history.state.modalState).toEqual([
      { type: 'file', id: fileId }
    ])

    // 無効チャンネル + `?file=` の初回リダイレクトで
    // `router.replace` が新しいhistory.stateを書き込む状況を再現する
    window.history.replaceState(
      { ...window.history.state, modalState: undefined },
      ''
    )
    expect(window.history.state.modalState).toBeUndefined()
    // store側には残っている
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    modalStore.syncFileModal(fileId)
    expect(window.history.state.modalState).toEqual([
      { type: 'file', id: fileId }
    ])
  })

  test('history.stateへ渡すモーダル状態の要素がproxyでない', () => {
    // jsdomはhistory.stateの直列化をしないため、
    // 実ブラウザでDataCloneErrorになるproxy混入を直接確認する
    const replaceState = vi.spyOn(window.history, 'replaceState')
    const pushState = vi.spyOn(window.history, 'pushState')
    try {
      modalStore.pushModal({ type: 'user', id: 'user-id' })
      // 既存モーダルを残したままpushModal / replaceModalしても同様
      modalStore.pushModal({ type: 'user', id: 'other-user-id' })
      modalStore.replaceModal({ type: 'user', id: 'replaced-user-id' })
      // 既存モーダル (proxy経由で読まれる) を残したまま積む・置き換える・外す
      modalStore.syncFileModal(fileId)
      modalStore.syncFileModal(otherFileId)
      modalStore.syncFileModal(undefined)

      expect(replaceState).toHaveBeenCalled()
      expect(pushState).toHaveBeenCalled()
      for (const [state] of [
        ...replaceState.mock.calls,
        ...pushState.mock.calls
      ]) {
        const entries = (state as { modalState?: unknown[] }).modalState
        expect(entries).toBeDefined()
        for (const entry of entries ?? []) {
          expect(isReactive(entry)).toBe(false)
          expect(() => structuredClone(entry)).not.toThrow()
        }
      }
    } finally {
      replaceState.mockRestore()
      pushState.mockRestore()
    }
  })

  test('?file=を表示に使うのは最終表示ルートのみ', () => {
    // チャンネル・DM・クリップフォルダでは表示する
    expect(isFileModalRoute(RouteName.Channel)).toBe(true)
    expect(isFileModalRoute(RouteName.User)).toBe(true)
    expect(isFileModalRoute(RouteName.ClipFolders)).toBe(true)
    // リダイレクト先が表示を所有するルートでは表示しない
    // (`/files/A?file=B` でBが先に開かないようにする)
    expect(isFileModalRoute(RouteName.Index)).toBe(false)
    expect(isFileModalRoute(RouteName.Message)).toBe(false)
    expect(isFileModalRoute(RouteName.File)).toBe(false)
    // MainPage以外のルートでは表示しない
    // (設定画面の上にモーダルが開かないようにする)
    expect(isFileModalRoute(RouteName.Settings)).toBe(false)
    expect(isFileModalRoute(RouteName.Login)).toBe(false)
    expect(isFileModalRoute(RouteName.NotFound)).toBe(false)
    expect(isFileModalRoute(undefined)).toBe(false)
    expect(isFileModalRoute(null)).toBe(false)
  })

  test('ファイルを開く遷移先は表示ルートでのみ?file=になる', () => {
    expect(
      constructFileModalLocation(
        {
          name: RouteName.Channel,
          path: channelPath,
          query: { message: 'message-id' },
          hash: '#hash'
        },
        fileId
      )
    ).toEqual({
      path: channelPath,
      query: { message: 'message-id', file: fileId },
      hash: '#hash'
    })
    // not-found等の表示できないルートでは /files/:id へ遷移する
    expect(
      constructFileModalLocation(
        {
          name: RouteName.NotFound,
          path: '/messages/invalid',
          query: {},
          hash: ''
        },
        fileId
      )
    ).toBe(`/files/${fileId}`)
  })

  test('?file= (空文字列) はファイル指定なしとして扱う', () => {
    expect(getFileQueryId({ file: '' })).toBeUndefined()
    expect(getFileQueryId({ file: fileId })).toBe(fileId)
    expect(getFileQueryId({})).toBeUndefined()
  })

  test('ファイルリンクはhrefを維持し、通常クリックで?file=へ遷移する', async () => {
    await router.push({
      path: channelPath,
      query: { message: 'message-id' },
      hash: '#hash'
    })
    await waitForExpectation(() => {
      expect(router.currentRoute.value.query).toEqual({
        message: 'message-id'
      })
    })

    const { app, link } = mountFileLink()

    expect(link.fileLink.value).toBe(`/files/${fileId}`)

    const historyLength = window.history.length
    const click = new MouseEvent('click', { button: 0, cancelable: true })
    link.onFileLinkClick(click)
    expect(click.defaultPrevented).toBe(true)
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe(channelPath)
      expect(router.currentRoute.value.query).toEqual({
        message: 'message-id',
        file: fileId
      })
      expect(router.currentRoute.value.hash).toBe('#hash')
    })
    // 保持すべきforwardがないためpushで開き、履歴エントリが増える
    expect(window.history.length).toBe(historyLength + 1)
    expect(isFileModalPushed()).toBe(true)
    app.unmount()
  })

  test('モーダルを表示できないルートでは/files/:idへ遷移して開く', async () => {
    await router.push('/settings')
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe('/settings')
    })

    await openFile()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe(`/files/${fileId}`)
    })
  })

  test('修飾キー付きクリックはhref通りの遷移に任せる', async () => {
    const { app, link } = mountFileLink()

    const click = new MouseEvent('click', {
      button: 0,
      ctrlKey: true,
      cancelable: true
    })
    link.onFileLinkClick(click)
    // 遷移しないことの確認なので、非同期処理を一通り流してから見る
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(click.defaultPrevented).toBe(false)
    expect(router.currentRoute.value.query['file']).toBeUndefined()
    app.unmount()
  })
})
