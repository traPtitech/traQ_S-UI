import type { LocationQuery, Router } from 'vue-router'
import { NavigationFailureType, isNavigationFailure } from 'vue-router'

import { getFirstQuery } from '/@/lib/basic/url'

import { RouteName, constructFilesPath } from './routes'

/** ファイルモーダルを表すクエリパラメータ名 (`?file={UUID}`) */
export const fileQueryKey = 'file'

export const getFileQueryId = (query: LocationQuery) =>
  // `?file=` (空文字列) はファイル指定なしとして扱う
  getFirstQuery(query[fileQueryKey]) || undefined

/**
 * `?file={UUID}` でファイルモーダルを表示するルートかどうか。
 * リダイレクトを行う Index / Message / File ではリダイレクト先が
 * 表示を所有するため対象外とし (特に `/files/A?file=B` で
 * パスの A とクエリの B が競合しないようにする)、
 * MainPage 以外のルート (Settings 等) でも表示しない
 * (MainPage が keep-alive で残っている場合に、設定画面の上に
 * モーダルが開いてしまうのを防ぐ)。
 */
export const isFileModalRoute = (
  routeName: string | symbol | null | undefined
) => {
  if (typeof routeName !== 'string') return false
  return (
    routeName === RouteName.Channel ||
    routeName === RouteName.User ||
    routeName === RouteName.ClipFolders
  )
}

type FileModalRouteLocation = {
  name?: string | symbol | null
  path: string
  query: LocationQuery
  hash: string
}

/**
 * ファイルを開く遷移先を組み立てる。`?file=` でモーダルを表示できる
 * ルートでは現在のパス・既存クエリ・ハッシュを維持して `?file={UUID}` を
 * 付け、それ以外のルート (not-found 等) では `/files/:id` へ遷移する
 * (付けてもモーダルが開かないため)。
 * 表示できるルートでは `openFileModal` がこの遷移先へ遷移する
 * (保持すべきforward historyがある場合のみ `router.replace` し、
 * それ以外は `router.push` する)。
 */
export const constructFileModalLocation = (
  currentRoute: FileModalRouteLocation,
  fileId: string
) =>
  isFileModalRoute(currentRoute.name)
    ? {
        path: currentRoute.path,
        query: { ...currentRoute.query, [fileQueryKey]: fileId },
        hash: currentRoute.hash
      }
    : constructFilesPath(fileId)

/**
 * `router.push` で開いたファイルモーダルの履歴エントリに載せる目印。
 * このエントリでは「戻る」もUI操作での閉じ方も履歴を1つ戻るだけで
 * 自然に閉じられるため、guardの「戻る」捕捉や `router.replace` での
 * 閉じ方を使わない。
 */
const fileModalPushedKey = 'fileModalPushed'

export const isFileModalPushed = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.[fileModalPushedKey] === true

/**
 * 現在の履歴エントリが `router.push` で開いたファイルモーダルかどうか。
 * 「戻る」捕捉の判定時点では `history.state` が遷移先エントリのものに
 * なっているため、遷移元エントリの目印はここで追跡する
 * (`installFileModalHistoryGuard` の `afterEach` で更新する)。
 */
let lastEntryFileModalPushed = isFileModalPushed()

/**
 * `openFileModal` の `router.push` が完了したら、遷移先エントリへ
 * 目印を載せるための保留フラグ (`afterEach` で消費する)。
 */
let pendingFileModalPush = false

/**
 * ファイルモーダルを開く。表示できるルートでは、保持すべき
 * 「進む」先 (forward history) がある場合にだけ現在の履歴エントリを
 * `?file={UUID}` 付きへ置き換える (`router.replace`)。
 * 閉じるときもクエリを取り除く `router.replace` で元のURLへ戻し、
 * 開いている間の「戻る」は guard が捕捉してモーダルだけを閉じる
 * (`installFileModalHistoryGuard`) ため、画像の開閉で
 * 元の「進む」先が潰れることはない。
 *
 * 保持すべき「進む」先がない以下の場合は `router.push` で開き、
 * 履歴エントリに目印 (`fileModalPushedKey`) を載せる。
 * 「戻る」でもUI操作 (`popModal`) でも履歴を1つ戻って自然に閉じられ、
 * 閉じた後に「進む」を押せば従来どおり画像を再び開ける。
 * 別画像を開いたときは古い `?file=` エントリが `push` で上書きされる。
 * - 「進む」先がない、または「進む」先が `?file=` 付きエントリ
 *   (新規タブ / PWA起動直後や、1回目の画像を閉じた直後など)
 * - 既に他のモーダル (`pushModal`) が開いている
 * - 「戻る」先がない (`history.state.back` がない)。
 *   `replace` だと「戻る」が無効のままになったり外部サイトへ
 *   離脱してしまったりする
 *
 * 既にファイルモーダルが開いている場合の別ファイルへの切り替えは
 * 現在のエントリの置き換え (`router.replace`) で行い、
 * 目印 (`fileModalPushedKey`) は `afterEach` で引き継ぐ。
 *
 * 表示できないルートでは通常の画面遷移として `/files/:id` へ進む。
 */
export const openFileModal = (
  targetRouter: Router,
  currentRoute: FileModalRouteLocation,
  fileId: string
) => {
  const location = constructFileModalLocation(currentRoute, fileId)
  if (!isFileModalRoute(currentRoute.name)) {
    return targetRouter.push(location)
  }
  const state = window.history.state as {
    back?: string | null
    forward?: string | null
    modalState?: { type?: string }[]
  } | null
  const topModalType = state?.modalState?.at(-1)?.type
  // 保持すべき「進む」先は、`?file=` 付きのファイルモーダル
  // エントリでない forward history のみ
  const forwardRoute = state?.forward
    ? targetRouter.resolve(state.forward)
    : undefined
  const hasNonFileForward =
    forwardRoute !== undefined &&
    !(isFileModalRoute(forwardRoute.name) && getFileQueryId(forwardRoute.query))
  const alreadyFileModalOpen =
    !!getFileQueryId(currentRoute.query) || topModalType === 'file'
  if (
    alreadyFileModalOpen ||
    (state?.back && topModalType === undefined && hasNonFileForward)
  ) {
    return targetRouter.replace(location)
  }
  pendingFileModalPush = true
  return targetRouter.push(location)
}

/** ファイルモーダルを閉じる遷移先 (現在のURLから `?file=` だけを取り除く) */
export const constructCloseFileModalLocation = (
  currentRoute: Omit<FileModalRouteLocation, 'name'>
) => {
  const query = { ...currentRoute.query }
  delete query[fileQueryKey]
  return { path: currentRoute.path, query, hash: currentRoute.hash }
}

const getHistoryPosition = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.['position'] as number | undefined

/**
 * 現在の履歴エントリの `position`。
 * 「戻る」捕捉の判定はguardとモーダルストアの双方で必要になるため、
 * 追跡と判定はこのモジュールに集約する。
 */
let lastHistoryPosition = getHistoryPosition() ?? 0

/**
 * 遷移元が `?file=` 付きエントリで、遷移が「戻る」方向の履歴遷移なら、
 * そのファイルIDを返す。開閉は `router.replace` で行うため
 * `?file=` 付きエントリの前後は閲覧履歴のエントリであり、
 * そのまま戻るとモーダルを閉じる代わりに前の画面へ移動してしまう。
 * guardはこの遷移を捕捉してモーダルだけを閉じる。
 * 入れ子モーダルを閉じる「戻る」(同一URL・同一 `position` の
 * エントリへ戻る) と、`router.push` で開いたエントリからの
 * 「戻る」(自然に閉じる) は対象外。
 * push/replaceでは `history.state` が遷移元のままなので
 * `position` が現在値より小さくなることはなく、
 * リンククリック等の画面遷移は捕捉されない。
 * 同一 `position` の「戻る」は捕捉しない
 * (Vue Router は `info.delta === 0` のときに `return false` されると
 * `history.go(-1, false)` でさらに1つ前のエントリへ
 * 突き抜けてしまうため)。
 */
type FileModalFromLocation = {
  name?: string | symbol | null
  query: LocationQuery
  fullPath: string
}

const resolveBackInterceptedFileId = (
  to: { fullPath: string },
  from: FileModalFromLocation,
  position: number | undefined,
  stateCurrentFullPath: string | undefined
) => {
  const fileId = isFileModalRoute(from.name)
    ? getFileQueryId(from.query)
    : undefined
  if (
    !fileId ||
    // `router.push` で開いたエントリでは「戻る」で自然に閉じるため捕捉しない
    lastEntryFileModalPushed ||
    to.fullPath === from.fullPath ||
    // popstateでは `history.state.current` が遷移先を指す。
    // push/replaceでは遷移元を指したままなので、
    // 遷移先と一致しない場合は履歴遷移ではない
    // (入れ子モーダルを「戻る」で閉じた直後のcloseModalのreplace等を
    // 同一positionへの「戻る」と誤認しないため)
    to.fullPath !== stateCurrentFullPath ||
    !(position !== undefined && position < lastHistoryPosition)
  ) {
    return undefined
  }
  return fileId
}

/**
 * `popstate` が、guardによって捕捉される
 * 「`?file=`付きエントリからの『戻る』」なら、そのファイルIDを返す。
 * モーダルストアが、捕捉されて元の位置へ戻るまでの間に
 * モーダルを閉じてしまわないよう同期をスキップするために使う。
 * 判定はguard (`beforeEach`) と共有する。
 */
export const getBackInterceptedFileModalId = (
  event: PopStateEvent,
  currentRoute: FileModalFromLocation,
  targetRouter: Pick<Router, 'resolve'>
) => {
  const current = event.state?.current as string | undefined
  if (!current) return undefined
  const to = targetRouter.resolve(current)
  return resolveBackInterceptedFileId(
    to,
    currentRoute,
    getHistoryPosition(event.state),
    to.fullPath
  )
}

/**
 * 保持すべき「進む」先がある場合に `router.replace` で開いた
 * ファイルモーダルについて、履歴遷移を捕捉するguardを登録する。
 *
 * 開閉自体は `router.replace` で行う (`openFileModal` と
 * モーダルストアの `closeModal`) ため、forward historyは破棄されない。
 * その代わり、開いている間の「戻る」は前の画面への移動ではなく
 * モーダルを閉じる操作として捕捉する:
 * 遷移をキャンセルしてVue Routerに元の履歴位置へ戻させ、
 * 戻ったことを確認してから `?file=` を取り除くreplaceで閉じる。
 * 「進む」側のエントリには触れないので、その後の「進む」で
 * 元のforward先へ移動できる。
 * `router.push` で開いたエントリ (`openFileModal` のフォールバック) では
 * 「戻る」で自然に閉じるため捕捉しない。閉じた後の「進む」で
 * 画像が再び開くのも従来どおりの挙動として許容する。
 * ファイルモーダルを表示しないルート (Settings等) への遷移は
 * 捕捉しない。
 */
export const installFileModalHistoryGuard = (targetRouter: Router) => {
  // import評価時点ではcreateWebHistory()前でhistory.stateが未初期化の
  // 場合があるため、登録時点で現在のエントリから追跡値を同期する
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastEntryFileModalPushed = isFileModalPushed()

  /**
   * 「戻る」捕捉後の復帰待ち。復帰popstateが来ないまま
   * 別のナビゲーションに割り込まれた場合に備え、
   * リスナー解除とフラグリセットをまとめて行えるようにする。
   */
  let pendingCloseAfterRestore:
    { fromFullPath: string; cancel: () => void } | undefined
  /**
   * キャンセルした「戻る」が元の履歴位置へ戻るpopstateを待ち、
   * 戻ったエントリに対して `?file=` を取り除くreplaceで閉じる。
   * 復帰前にreplaceすると「戻る」先のエントリを書き換えてしまうため、
   * 必ず復帰を確認してから行う。復帰でないpopstateが先に来たら
   * (想定外の履歴操作) 何もせず諦める。
   */
  const scheduleCloseAfterRestore = (
    fromFullPath: string,
    closeLocation: ReturnType<typeof constructCloseFileModalLocation>
  ) => {
    if (pendingCloseAfterRestore) return
    const onPopState = (event: PopStateEvent) => {
      pendingCloseAfterRestore = undefined
      window.removeEventListener('popstate', onPopState)
      const current = event.state?.current as string | undefined
      // 直接表示のエントリではエンコード表記がfullPathと異なる場合が
      // あるため、解決後のfullPathで比較する
      if (!current || targetRouter.resolve(current).fullPath !== fromFullPath) {
        return
      }
      // popstateの配送 (Vue Router側の復帰処理含む) が終わってから
      // replaceする。配送中に遷移を始めると復帰処理と競合しうる
      queueMicrotask(() => {
        targetRouter.replace(closeLocation).catch(() => undefined)
      })
    }
    pendingCloseAfterRestore = {
      fromFullPath,
      cancel: () => {
        pendingCloseAfterRestore = undefined
        window.removeEventListener('popstate', onPopState)
      }
    }
    window.addEventListener('popstate', onPopState)
  }

  targetRouter.beforeEach((to, from) => {
    // 初回遷移 (直接表示) は対象外
    if (from.matched.length === 0) return true

    const position = getHistoryPosition()
    const stateCurrent = window.history.state?.current as string | undefined
    const stateCurrentFullPath = stateCurrent
      ? targetRouter.resolve(stateCurrent).fullPath
      : undefined

    if (
      resolveBackInterceptedFileId(to, from, position, stateCurrentFullPath)
    ) {
      scheduleCloseAfterRestore(
        from.fullPath,
        constructCloseFileModalLocation(from)
      )
      return false
    }

    return true
  })

  targetRouter.afterEach((to, _from, failure) => {
    if (failure) {
      // 「戻る」捕捉で `return false` した直後、Vue Routerが元の
      // 履歴位置へ戻す前に別のナビゲーションが割り込んで
      // `cancelled` になると、復帰popstateが来ずリスナーと
      // フラグが残って次の「戻る」捕捉が無視されてしまうため、
      // キャンセル時にも復帰待ちを解除する
      // (捕捉自体の `aborted` では解除しない)
      if (isNavigationFailure(failure, NavigationFailureType.cancelled)) {
        pendingCloseAfterRestore?.cancel()
      }
      pendingFileModalPush = false
      return
    }
    // 復帰待ちの間に別の画面への遷移が完了した場合も、
    // 復帰popstateで古いエントリを書き換えないよう解除する
    if (
      pendingCloseAfterRestore &&
      to.fullPath !== pendingCloseAfterRestore.fromFullPath
    ) {
      pendingCloseAfterRestore.cancel()
    }
    const position = getHistoryPosition() ?? lastHistoryPosition
    // `router.push` で開いたファイルモーダルの目印を同期する。
    // Vue Router の `replace` は既存の `history.state` の
    // プロパティを引き継ぐため、ファイルモーダルを表示しない
    // ルートへのreplaceで目印が残留しないよう、
    // ファイルモーダル表示エントリかどうかを前提に判定する
    const isFileModalEntry =
      isFileModalRoute(to.name) && !!getFileQueryId(to.query)
    const fileModalPushed = isFileModalEntry
      ? pendingFileModalPush ||
        isFileModalPushed() ||
        (position === lastHistoryPosition && lastEntryFileModalPushed)
      : false
    pendingFileModalPush = false
    lastEntryFileModalPushed = fileModalPushed
    const state = window.history.state as Record<string, unknown> | null
    if (fileModalPushed && !isFileModalPushed()) {
      // push完了時や、replaceで目印だけ落ちたエントリへ書き込む
      window.history.replaceState({ ...state, [fileModalPushedKey]: true }, '')
    } else if (!fileModalPushed && state && fileModalPushedKey in state) {
      // 非ファイルモーダルエントリへ残留した目印を削除する
      const nextState = { ...state }
      delete nextState[fileModalPushedKey]
      window.history.replaceState(nextState, '')
    }
    lastHistoryPosition = position
  })
}
