import { computed, ref, toRaw, watch } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { wait } from '/@/lib/basic/timer'
import router, {
  constructCloseFileModalLocation,
  getBackInterceptedFileModalId,
  getFileQueryId,
  getForwardFileModalId,
  modalHistorySequenceKey,
  nextModalHistorySequence
} from '/@/router'
import type { ModalState } from '/@/store/ui/modal/states'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { FileId } from '/@/types/entity-ids'

const useModalStorePinia = defineStore('ui/modal', () => {
  const modalState = ref<ModalState[]>([])
  const currentState = computed(() => modalState.value.at(-1))

  window.addEventListener('popstate', event => {
    // 「進む」で `?file=` 付きエントリへ進もうとした場合と、
    // ファイルモーダルを開いた状態で「戻る」を押した場合は、
    // ルーターのguardが遷移をキャンセル・捕捉してモーダルだけを
    // 開閉するため、その間の一瞬だけ表示が切り替わらないよう
    // 同期をスキップする。
    // 判定と履歴positionの追跡はルーター側に集約されている。
    // 現在のルートは遷移完了前のものから読む。
    const currentRoute = router.currentRoute.value
    const currentFileId = getFileQueryId(currentRoute.query)
    if (
      getForwardFileModalId(event, currentFileId, router) !== undefined ||
      getBackInterceptedFileModalId(event, currentRoute, router) !== undefined
    ) {
      // guardが元の履歴位置へ戻すので、戻った先のpopstateで同期する
      // (同一positionへの「戻る」はreplaceリダイレクトで閉じるため
      // popstateは来ず、ルート変更側の同期で閉じる)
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
        // historyのstateにはproxyされたobjectは入らないのでtoRawする。
        // 呼び出し側が `modalState.value` のfilter/slice/spreadで
        // 組み立てた配列では各要素がproxyのまま残るため、
        // 配列だけでなく要素もtoRawする
        modalState: newModalState.map(state => toRaw(state))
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
   * 開閉は現在の履歴エントリの置き換え (`router.replace`) で行い、
   * モーダル状態はそのエントリの `history.state` に載せる。
   * 「戻る」はルーターのguardが捕捉してクエリを取り除くため、
   * 前の画面へ移動せずモーダルだけが閉じ、forward historyも残る。
   */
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
      // リダイレクトの `router.replace` が新しい `history.state` を
      // 書き込んで `modalState` を落とした場合 (無効チャンネル +
      // `?file=` の初回表示など) は、store側に残っている状態を
      // 現在の履歴エントリへ書き戻す。書き戻さないと、入れ子
      // モーダルを開いて「戻る」を押した際にファイルモーダルまで
      // 閉じて `?file=` だけがURLに残ってしまう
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
    // スタックの下段に別のファイルモーダルが残っていても
    // 二重に積まないよう、既存のファイルモーダルを除いて積む
    // (スタック上のファイルモーダルは高々1つ)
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
        // historyのstateにはproxyされたobjectは入らないのでtoRawする。
        // 既存要素もproxyのまま残らないよう要素ごとにtoRawする
        modalState: [
          ...modalState.value.map(state => toRaw(state)),
          toRaw(newModalState)
        ],
        // 同じpositionのエントリ同士でも「戻る」「進む」を
        // 区別できるよう、単調増加カウンタを載せる
        [modalHistorySequenceKey]: nextModalHistorySequence()
      },
      ''
    )
    modalState.value = history.state.modalState
  }

  /**
   * モーダルを開き、現在の`history.state`を置き換える
   */
  const replaceModal = (newModalState: ModalState) => {
    // 要素のtoRawはsetModalState側でまとめて行う
    setModalState([...modalState.value.slice(0, -1), newModalState])
  }

  /**
   * モーダルを閉じ、場合によって適切な処理をする
   */
  const popOrCloseModal = async () => {
    if (
      // ファイルモーダルは履歴エントリを置き換えて開いているため、
      // 履歴を戻らずクエリを取り除いて閉じる
      // (戻ると前の画面へ移動してしまう)
      currentState.value?.type === 'file' ||
      (isOnInitialModalRoute.value && modalState.value.length === 1)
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
   * モーダルを閉じ、現在の画面のURLからモーダル用のクエリを取り除く
   *
   * ファイルモーダルは履歴エントリを置き換えて開いているため、
   * 閉じるときも履歴を戻らず `?file=` を取り除くreplaceで閉じる
   * (`?file={UUID}`付きURLを直に開いた場合も同様)。
   * 現在のパスと他のクエリは維持するので、チャンネル・DM・
   * クリップフォルダのいずれの上でも閉じられ、
   * forward historyも破棄されない。
   * 注意: ファイルモーダル以外のモーダルは履歴にstateが乗っているため、
   * このメソッドで閉じるとhistoryとの同期を破壊する。
   * 直接開いた画面のモーダルを閉じる等以外で呼ばない
   */
  const closeModal = async () => {
    setModalState(modalState.value.slice(0, -1))

    const currentRoute = router.currentRoute.value
    if (getFileQueryId(currentRoute.query)) {
      // 完了前に後続の遷移 (モーダル内リンクのpush等) が走ると
      // キャンセルされて `?file=` が残るため、必ずawaitする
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
      // ファイルモーダルはreplaceで、それ以外は履歴を戻って閉じるため、
      // スタックの並びによらず最上段から1つずつ閉じる
      while (modalState.value.length > 0) {
        const length = modalState.value.length
        await popOrCloseModal()
        if (modalState.value.length >= length) {
          // 同期のずれ等で閉じられなかった場合は無限ループを避けて止める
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
