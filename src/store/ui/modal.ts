import { computed, ref, toRaw } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { wait } from '/@/lib/basic/timer'
import router, {
  constructCloseFileModalLocation,
  getFileQueryId,
  isBackInterceptedFileModalPopState,
  isFileModalPushed
} from '/@/router'
import type { ModalState } from '/@/store/ui/modal/states'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { FileId } from '/@/types/entity-ids'

const useModalStorePinia = defineStore('ui/modal', () => {
  const modalState = ref<ModalState[]>([])
  const currentState = computed(() => modalState.value.at(-1))

  window.addEventListener('popstate', event => {
    // replace で開いたモーダルからの「戻る」は guard が捕捉して閉じるため、
    // その間だけ表示が切り替わらないよう同期をスキップする
    const currentRoute = router.currentRoute.value
    if (isBackInterceptedFileModalPopState(event, currentRoute, router)) {
      return
    }

    // history.stateとstoreの同期をとる
    if (event.state?.modalState) {
      modalState.value = event.state.modalState
    } else {
      modalState.value = []
    }
  })

  /** モーダルを非表示にしようとしている最中か */
  const isClearingModal = ref(false)

  const shouldShowModal = computed(
    () => modalState.value.length > 0 && !isClearingModal.value
  )

  const setModalState = (newModalState: ModalState[]) => {
    history.replaceState(
      {
        ...history.state,
        // history の state には proxy が入らないため、要素も toRaw する
        modalState: newModalState.map(state => toRaw(state))
      },
      ''
    )

    modalState.value = history.state.modalState
  }

  const clearModalState = () => {
    setModalState([])
  }

  const syncFileModal = (fileId: FileId | undefined) => {
    const historyModalState = history.state?.modalState as
      ModalState[] | undefined

    if (!fileId) {
      if (
        modalState.value.some(state => state.type === 'file') ||
        historyModalState?.some(state => state.type === 'file')
      ) {
        setModalState(modalState.value.filter(state => state.type !== 'file'))
      }
      return
    }

    if (
      modalState.value.some(
        state => state.type === 'file' && state.id === fileId
      )
    ) {
      // リダイレクトの replace が `modalState` を落とした場合は書き戻す
      // (入れ子モーダルを「戻る」で閉じた際に `?file=` だけ残るのを防ぐ)
      if (
        !historyModalState?.some(
          state => state.type === 'file' && state.id === fileId
        )
      ) {
        setModalState(modalState.value)
      }
      return
    }

    const fileModalState: ModalState = { type: 'file', id: fileId }

    // ファイルモーダルは高々1つに保つ
    setModalState([
      ...modalState.value.filter(state => state.type !== 'file'),
      fileModalState
    ])
  }

  /**
   * モーダルを開き、`history.state`に状態を追加する
   */
  const pushModal = (newModalState: ModalState) => {
    history.pushState(
      {
        ...history.state,
        // history の state には proxy が入らないため、要素も toRaw する
        modalState: [
          ...modalState.value.map(state => toRaw(state)),
          toRaw(newModalState)
        ]
      },
      ''
    )

    modalState.value = history.state.modalState
  }

  /**
   * モーダルを開き、現在の`history.state`を置き換える
   */
  const replaceModal = (newModalState: ModalState) => {
    setModalState([...modalState.value.slice(0, -1), newModalState])
  }

  /**
   * モーダルを閉じ、場合によって適切な処理をする
   */
  const popOrCloseModal = async () => {
    if (
      // replace で開いた場合は履歴を戻ると前の画面へ移動してしまうため、
      // クエリを取り除いて閉じる。push で開いた場合は履歴を戻って閉じる
      currentState.value?.type === 'file' &&
      !isFileModalPushed()
    ) {
      await closeModal()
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
   * モーダルを閉じ、現在の画面のURLからモーダル用のクエリを取り除く。
   * 注意: ファイルモーダル以外のモーダルは履歴に state が乗っているため、
   * このメソッドで閉じると history との同期を破壊する
   */
  const closeModal = async () => {
    setModalState(modalState.value.slice(0, -1))

    const currentRoute = router.currentRoute.value

    if (getFileQueryId(currentRoute.query)) {
      // 後続の遷移でキャンセルされ `?file=` が残らないよう await する
      await router
        .replace(constructCloseFileModalLocation(currentRoute))
        .catch(() => undefined)
    }
  }

  /**
   * 全てのモーダルを閉じる
   */
  const clearModal = async () => {
    isClearingModal.value = true

    try {
      // 開き方により閉じ方が異なるため、最上段から1つずつ閉じる
      while (modalState.value.length > 0) {
        const length = modalState.value.length
        await popOrCloseModal()

        if (modalState.value.length >= length) {
          // 閉じられなかった場合は無限ループを避けて止める
          break
        }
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
