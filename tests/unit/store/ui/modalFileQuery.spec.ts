import { createApp, defineComponent, h, isReactive, nextTick, watch } from 'vue'

import { createPinia, setActivePinia } from 'pinia'

import useFileLink from '/@/composables/files/useFileLink'
import router, {
  RouteName,
  constructFileModalLocation,
  getFileQueryId,
  getForwardFileModalId,
  isFileModalRoute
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
 * 「進む」キャンセル時は元の位置へ戻るpopstateも続くため、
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

  /** 「進む」がキャンセルされて元のURLへ戻り、モーダルが開かないこと */
  const expectForwardCancelled = async () => {
    await traverseHistory(() => window.history.forward())
    await waitForExpectation(() => {
      expect(window.location.pathname + window.location.search).toBe(
        channelPath
      )
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  }

  beforeEach(async () => {
    modalStore.isOnInitialModalRoute.value = false
    await router.push(channelPath).catch(() => undefined)
    modalStore.clearModalState()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.fullPath).toBe(channelPath)
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('?file=への遷移で開き、「戻る」で閉じる', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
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

  test('「進む」で再び開かず、2回目も開かない。明示的な遷移では開ける', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    await traverseHistory(() => window.history.back())
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toBeUndefined()
    })

    await expectForwardCancelled()
    await expectForwardCancelled()

    // 同じ画像をクリックし直した場合は開ける
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value).toEqual({
        type: 'file',
        id: fileId
      })
    })
  })

  test('後続エントリから「戻る」で?file=へ戻ると開く', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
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
  })

  test('ファイルモーダル上の入れ子モーダルへは「進む」で戻れる', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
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
  })

  test('Escapeキーで閉じて履歴を戻る', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.shouldShowModal.value).toBe(true)
    })

    await traverseHistory(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    )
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
    modalStore.isOnInitialModalRoute.value = true

    await modalStore.popOrCloseModal()
    await waitForExpectation(() => {
      expect(router.currentRoute.value.path).toBe('/clip-folders/folder-id')
      expect(router.currentRoute.value.query).toEqual({
        message: 'message-id'
      })
      expect(modalStore.currentState.value).toBeUndefined()
    })
  })

  test('直接開いて入れ子モーダルを経て閉じた後も「進む」で開かない', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    modalStore.isOnInitialModalRoute.value = true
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

    await expectForwardCancelled()
  })

  test('clearModal完了直後に遷移しても?file=が残らない', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await waitForExpectation(() => {
      expect(modalStore.currentState.value?.type).toBe('file')
    })
    modalStore.isOnInitialModalRoute.value = true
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

  test('ファイルモーダルを表示しないルートへの「進む」はブロックされない', async () => {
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

  test('入れ子モーダル後にreplaceで?file=が落ちても「戻る」で開く', async () => {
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

    // 同じposition・同じURLでも「戻る」はforwardとして
    // キャンセルされず、ファイルモーダルが開く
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

  test('forward判定はrouter.resolveでguardと同じルート判定になる', () => {
    // 現在位置より先の履歴エントリへのpopstateを再現する
    const forwardEvent = (current: string) =>
      new PopStateEvent('popstate', {
        state: { current, position: Number.MAX_SAFE_INTEGER }
      })

    // 末尾スラッシュなしの /channels もChannelルートとして扱う
    expect(
      getForwardFileModalId(
        forwardEvent(`/channels?file=${fileId}`),
        undefined,
        router
      )
    ).toBe(fileId)
    expect(
      getForwardFileModalId(
        forwardEvent(`${channelPath}?file=${fileId}`),
        undefined,
        router
      )
    ).toBe(fileId)
    // NotFoundになるパスは前方一致でも対象外
    expect(
      getForwardFileModalId(
        forwardEvent(`/users/a/b?file=${fileId}`),
        undefined,
        router
      )
    ).toBeUndefined()
    expect(
      getForwardFileModalId(
        forwardEvent(`/clip-folders/a/b?file=${fileId}`),
        undefined,
        router
      )
    ).toBeUndefined()
    // 同名クエリは最初の値を取る
    expect(
      getForwardFileModalId(
        forwardEvent(`${channelPath}?file=${fileId}&file=${otherFileId}`),
        undefined,
        router
      )
    ).toBe(fileId)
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
    app.unmount()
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
