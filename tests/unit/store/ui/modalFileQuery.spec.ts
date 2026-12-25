import { createApp, defineComponent, h, nextTick, watch } from 'vue'

import { createPinia, setActivePinia } from 'pinia'

import useFileLink from '/@/composables/files/useFileLink'
import router, { getFileQueryId } from '/@/router'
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

const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 30))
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

  watch(
    () => getFileQueryId(router.currentRoute.value.query),
    id => modalStore.syncFileModal(id),
    { immediate: true }
  )

  beforeEach(async () => {
    modalStore.isOnInitialModalRoute.value = false
    await router.push(channelPath).catch(() => undefined)
    modalStore.clearModalState()
    await settle()
  })

  test('?file=への遷移で開き、「戻る」で閉じる', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    window.history.back()
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()
  })

  test('「進む」で再び開かず、2回目も開かない。明示的な遷移では開ける', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    window.history.back()
    await settle()
    expect(modalStore.currentState.value).toBeUndefined()

    window.history.forward()
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()

    window.history.forward()
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()

    // 同じ画像をクリックし直した場合は開ける
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })
  })

  test('後続エントリから「戻る」で?file=へ戻ると開く', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    await router.push('/channels/random')
    await settle()
    expect(modalStore.currentState.value).toBeUndefined()

    window.history.back()
    await settle()
    expect(router.currentRoute.value.query['file']).toBe(fileId)
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })
  })

  test('ファイルモーダル上の入れ子モーダルへは「進む」で戻れる', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    modalStore.pushModal({ type: 'user', id: 'user-id' })
    expect(modalStore.currentState.value?.type).toBe('user')

    window.history.back()
    await settle()
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    window.history.forward()
    await settle()
    expect(modalStore.currentState.value?.type).toBe('user')
  })

  test('Escapeキーで閉じて履歴を戻る', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    expect(modalStore.shouldShowModal.value).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()
  })

  test('直接開いた場合はcloseModalでパスと他クエリを維持して閉じる', async () => {
    await router.push({
      path: '/clip-folders/folder-id',
      query: { message: 'message-id', file: fileId }
    })
    await settle()
    modalStore.isOnInitialModalRoute.value = true
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    await modalStore.popOrCloseModal()
    await settle()
    expect(router.currentRoute.value.path).toBe('/clip-folders/folder-id')
    expect(router.currentRoute.value.query).toEqual({
      message: 'message-id'
    })
    expect(modalStore.currentState.value).toBeUndefined()
  })

  test('直接開いて入れ子モーダルを経て閉じた後も「進む」で開かない', async () => {
    await router.push({ path: channelPath, query: { file: fileId } })
    await settle()
    modalStore.isOnInitialModalRoute.value = true
    modalStore.pushModal({ type: 'user', id: 'user-id' })

    window.history.back()
    await settle()
    expect(modalStore.currentState.value).toEqual({
      type: 'file',
      id: fileId
    })

    await modalStore.popOrCloseModal()
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()

    window.history.forward()
    await settle()
    expect(router.currentRoute.value.fullPath).toBe(channelPath)
    expect(modalStore.currentState.value).toBeUndefined()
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

  test('ファイルリンクはhrefを維持し、通常クリックで?file=へ遷移する', async () => {
    await router.push({
      path: channelPath,
      query: { message: 'message-id' }
    })
    await settle()

    const { app, link } = mountFileLink()

    expect(link.fileLink.value).toBe(`/files/${fileId}`)

    const click = new MouseEvent('click', { button: 0, cancelable: true })
    link.onFileLinkClick(click)
    await settle()
    expect(click.defaultPrevented).toBe(true)
    expect(router.currentRoute.value.path).toBe(channelPath)
    expect(router.currentRoute.value.query).toEqual({
      message: 'message-id',
      file: fileId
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
    await settle()
    expect(click.defaultPrevented).toBe(false)
    expect(router.currentRoute.value.query['file']).toBeUndefined()
    app.unmount()
  })
})
