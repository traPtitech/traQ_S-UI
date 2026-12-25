import { computed, ref, toRaw, watch } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import useChannelPath from '/@/composables/useChannelPath'
import { wait } from '/@/lib/basic/timer'
import router, {
  RouteName,
  constructChannelPath,
  constructUserPath,
  fileQueryKey,
  getFileQueryId
} from '/@/router'
import { useMainViewStore } from '/@/store/ui/mainView'
import type { ModalState } from '/@/store/ui/modal/states'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { FileId } from '/@/types/entity-ids'

const useModalStorePinia = defineStore('ui/modal', () => {
  const mainViewStore = useMainViewStore()

  const modalState = ref<ModalState[]>([])
  const currentState = computed(() => modalState.value.at(-1))

  /**
   * 現在のルートの履歴positionと `?file=` の値。
   * 「進む」で `?file=` 付きエントリへ進もうとした場合はルーターの
   * guardが遷移をキャンセルして元の位置へ戻すため、その間の
   * 一瞬だけモーダルが開かないよう、guardと同じ条件で
   * `popstate` の同期をスキップする判定に使う。
   */
  let lastHistoryPosition =
    (window.history.state?.position as number | undefined) ?? 0
  let currentFileId = getFileQueryId(router.currentRoute.value.query)
  router.afterEach((to, _from, failure) => {
    if (!failure) {
      lastHistoryPosition =
        (window.history.state?.position as number | undefined) ??
        lastHistoryPosition
      currentFileId = getFileQueryId(to.query)
    }
  })

  window.addEventListener('popstate', event => {
    const position = event.state?.position as number | undefined
    const fileId = getFileQueryId(
      Object.fromEntries(new URLSearchParams(window.location.search))
    )
    const isForwardToFileModal =
      fileId !== undefined &&
      fileId !== currentFileId &&
      position !== undefined &&
      (position > lastHistoryPosition ||
        (position === lastHistoryPosition &&
          event.state?.current ===
            window.location.pathname +
              window.location.search +
              window.location.hash)) &&
      !modalState.value.some(
        state => state.type === 'file' && state.id === fileId
      )
    if (isForwardToFileModal) {
      // guardがキャンセルして元の履歴位置へ戻すので、
      // 戻った先のpopstateで同期する
      return
    }
    // history.stateとstoreの同期をとる
    if (event.state?.modalState) {
      modalState.value = event.state.modalState
    } else {
      modalState.value = []
    }
  })

  /** ロード時からモーダルを表示していて、そこからモーダルを閉じたことがないか */
  const isOnInitialModalRoute = ref(false)

  /** モーダルを非表示にしようとしている最中か */
  const isClearingModal = ref(false)

  const shouldShowModal = computed(
    () => modalState.value.length > 0 && !isClearingModal.value
  )

  watch(modalState, state => {
    if (state.length === 0) {
      isOnInitialModalRoute.value = false
    }
  })

  const setModalState = (newModalState: ModalState[]) => {
    history.replaceState(
      {
        ...history.state,
        // historyのstateにはproxyされたobjectは入らないのでtoRawする
        modalState: toRaw(newModalState)
      },
      ''
    )
    modalState.value = history.state.modalState
  }

  const clearModalState = () => {
    setModalState([])
  }

  /**
   * `?file={UUID}` クエリとファイルモーダルの表示を同期する。
   * 現在の履歴エントリの `history.state` にモーダル状態を載せるため、
   * 「戻る」でクエリごと前のエントリへ戻ればモーダルも閉じる。
   */
  const syncFileModal = (fileId: FileId | undefined) => {
    if (!fileId) {
      if (modalState.value.some(state => state.type === 'file')) {
        setModalState(modalState.value.filter(state => state.type !== 'file'))
      }
      return
    }

    if (
      modalState.value.some(
        state => state.type === 'file' && state.id === fileId
      )
    ) {
      return
    }

    const fileModalState: ModalState = { type: 'file', id: fileId }
    if (currentState.value?.type === 'file') {
      // 別のファイルへ切り替える場合は最上段を置き換える
      setModalState([...modalState.value.slice(0, -1), fileModalState])
    } else {
      setModalState([...modalState.value, fileModalState])
    }
  }

  /**
   * モーダルを開き、`history.state`に状態を追加する
   */
  const pushModal = (newModalState: ModalState) => {
    history.pushState(
      {
        ...history.state,
        // historyのstateにはproxyされたobjectは入らないのでtoRawする
        modalState: [...toRaw(modalState.value), newModalState]
      },
      ''
    )
    modalState.value = history.state.modalState
  }

  /**
   * モーダルを開き、現在の`history.state`を置き換える
   */
  const replaceModal = (newModalState: ModalState) => {
    history.replaceState(
      {
        ...history.state,
        // historyのstateにはproxyされたobjectは入らないのでtoRawする
        modalState: [...toRaw(modalState.value).slice(0, -1), newModalState]
      },
      ''
    )
    modalState.value = history.state.modalState
  }

  /**
   * モーダルを閉じ、場合によって適切な処理をする
   */
  const popOrCloseModal = async () => {
    if (isOnInitialModalRoute.value && modalState.value.length === 1) {
      closeModal()
    } else {
      await popModal()
    }
  }

  /**
   * モーダルを閉じ、履歴をひとつ戻る
   */
  const popModal = async () => {
    history.back()

    // stateの同期待ち
    await new Promise(resolve => {
      window.addEventListener('popstate', resolve, { once: true })
    })
    // どのハンドラーが最後に発火するか保証されていないので一応待つ
    await wait(0)
  }

  /**
   * モーダルを閉じ、現在の画面のURLからモーダル用のクエリを取り除く
   *
   * これ以上戻るとtraQの外に出る時用のメソッド
   * (例: `?file={UUID}`付きURLや `/files/:id` を直に開いた場合)。
   * 現在のパスと他のクエリは維持するので、チャンネル・DM・
   * クリップフォルダのいずれの上でも閉じられる。
   * 注意: このメソッドをhistoryにstateが乗っている状態で呼ぶとhistoryとの同期を破壊するため、直接開いたファイル画面を閉じる等以外で呼ばない
   */
  const closeModal = () => {
    setModalState(modalState.value.slice(0, -1))

    const currentRoute = router.currentRoute.value
    if (getFileQueryId(currentRoute.query)) {
      const query = { ...currentRoute.query }
      delete query[fileQueryKey]
      router.replace({ path: currentRoute.path, query })
      return
    }

    if (currentRoute.name === RouteName.File) {
      // リダイレクト前に閉じられた場合のフォールバック
      const { channelIdToPathString } = useChannelPath()
      const primaryView = mainViewStore.primaryView.value
      if (primaryView.type === 'channel') {
        router.replace(
          constructChannelPath(
            channelIdToPathString(primaryView.channelId) as string
          )
        )
      } else if (primaryView.type === 'dm') {
        router.replace(constructUserPath(primaryView.userName))
      } else {
        // eslint-disable-next-line no-console
        console.warn('Unexpected closeModal')
      }
    }
  }

  /**
   * 全てのモーダルを閉じる
   */
  const clearModal = async () => {
    const length = modalState.value.length
    isClearingModal.value = true
    try {
      for (let i = 0; i < length; i++) {
        if (isOnInitialModalRoute.value && i === length - 1) {
          closeModal()
          continue
        }

        await popModal()
      }
    } finally {
      isClearingModal.value = false
    }
  }

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && shouldShowModal.value) {
      popOrCloseModal()
    }
  })

  return {
    isOnInitialModalRoute,
    isClearingModal,
    shouldShowModal,
    currentState,

    clearModalState,
    syncFileModal,
    pushModal,
    replaceModal,
    popOrCloseModal,
    popModal,
    closeModal,
    clearModal
  }
})

export const useModalStore = convertToRefsStore(useModalStorePinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useModalStorePinia, import.meta.hot))
}
