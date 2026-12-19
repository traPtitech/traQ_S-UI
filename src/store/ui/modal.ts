import { computed, ref, toRaw } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import useChannelPath from '/@/composables/useChannelPath'
import { wait } from '/@/lib/basic/timer'
import router, { constructChannelPath, constructUserPath } from '/@/router'
import { useMainViewStore } from '/@/store/ui/mainView'
import {
  getSuppressedFileModalIdOnPopstate,
  goBackUntilModalDepthDecreases,
  resolveModalStateOnPopstate
} from '/@/store/ui/modal/history'
import type { ModalState } from '/@/store/ui/modal/states'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'

const useModalStorePinia = defineStore('ui/modal', () => {
  const mainViewStore = useMainViewStore()

  const modalState = ref<ModalState[]>([])
  const currentState = computed(() => modalState.value.at(-1))

  /**
   * 履歴遷移で復元が抑制されたファイルモーダルのID。
   * ファイルルートの監視側が開き直さないよう、そこで消費する。
   * 明示的なクリックやファイルURLの直接表示では設定されない。
   */
  const suppressedFileModalId = ref<string | null>(null)

  const consumeSuppressedFileModal = (fileId: string) => {
    const isSuppressed = suppressedFileModalId.value === fileId
    suppressedFileModalId.value = null
    return isSuppressed
  }

  const clearSuppressedFileModal = () => {
    suppressedFileModalId.value = null
  }

  window.addEventListener('popstate', event => {
    // history.stateとstoreの同期をとる
    // ただし「戻る」で閉じたモーダルが「進む」で再び開かないようにする
    suppressedFileModalId.value = getSuppressedFileModalIdOnPopstate(
      modalState.value,
      event.state?.modalState
    )
    const resolved = resolveModalStateOnPopstate(
      modalState.value,
      event.state?.modalState
    )
    modalState.value = resolved
    if (event.state?.modalState && resolved !== event.state.modalState) {
      // 履歴側にも閉じた状態を書き戻して同期を保つ
      history.replaceState(
        { ...history.state, modalState: toRaw(resolved) },
        ''
      )
    }
  })

  /** ロード時からモーダルを表示していて、そこからモーダルを閉じたことがないか */
  const isOnInitialModalRoute = ref(false)

  /** モーダルを非表示にしようとしている最中か */
  const isClearingModal = ref(false)

  const shouldShowModal = computed(
    () => modalState.value.length > 0 && !isClearingModal.value
  )

  const clearModalState = () => {
    clearSuppressedFileModal()
    modalState.value = []
    history.replaceState({ ...history.state, modalState: [] }, '')
  }

  /**
   * モーダルを開き、`history.state`に状態を追加する
   */
  const pushModal = (newModalState: ModalState) => {
    clearSuppressedFileModal()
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
    clearSuppressedFileModal()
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

  const goBackOnce = async () => {
    history.back()

    // stateの同期待ち
    await new Promise(resolve => {
      window.addEventListener('popstate', resolve, { once: true })
    })
    // どのハンドラーが最後に発火するか保証されていないので一応待つ
    await wait(0)
  }

  /**
   * モーダルを一段閉じる。
   *
   * 抑制された遷移の書き戻しで同じ深さの履歴エントリが隣り合う
   * 場合があるため、深さが実際に減るまで履歴を戻る。
   */
  const popModal = async () => {
    await goBackUntilModalDepthDecreases(
      () => modalState.value.length,
      goBackOnce
    )
  }

  /**
   * モーダルを閉じ、現在開いているチャンネルにURLを変更する
   *
   * `history.state`が残り一個の状態で、これ以上戻るとtraQの外に出る時用のメソッド (例: `/files/:id`を直に開いた場合)
   * 注意: このメソッドをhistoryにstateが乗っている状態で呼ぶとhistoryとの同期を破壊するため、直接開いたファイル画面を閉じる等以外で呼ばない
   */
  const closeModal = () => {
    clearSuppressedFileModal()
    history.replaceState(
      {
        ...history.state,
        // historyのstateにはproxyされたobjectは入らないのでtoRawする
        modalState: [
          ...toRaw(modalState.value).slice(0, modalState.value.length - 2)
        ]
      },
      ''
    )
    modalState.value = history.state.modalState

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

  /**
   * 全てのモーダルを閉じる
   */
  const clearModal = async () => {
    isClearingModal.value = true
    try {
      // 同じ深さの履歴エントリが隣り合う場合があるため、
      // 回数ではなくモーダルが空になるまで閉じ続ける。
      // 初期表示のファイルルートでは、これ以上戻るとtraQの外に
      // 出てしまうので、最後の1段はcloseModalで閉じる。
      while (modalState.value.length > 0) {
        if (isOnInitialModalRoute.value && modalState.value.length === 1) {
          closeModal()
          break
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
    consumeSuppressedFileModal,
    clearSuppressedFileModal,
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
