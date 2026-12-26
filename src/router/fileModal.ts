import type { LocationQuery, Router } from 'vue-router'
import { NavigationFailureType, isNavigationFailure } from 'vue-router'

import { getFirstQuery } from '/@/lib/basic/url'

import { RouteName, constructFilesPath } from './routes'

export const fileQueryKey = 'file'

export const getFileQueryId = (query: LocationQuery) =>
  // `?file=` (空文字列) はファイル指定なしとして扱う
  getFirstQuery(query[fileQueryKey]) || undefined

// リダイレクト先が表示を所有するルート (Index / Message / File) や
// MainPage 以外 (Settings 等、keep-alive で残った MainPage 経由で
// 設定画面の上に開くのを防ぐ) では表示しない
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

// `router.push` で開いたエントリの目印。「戻る」で自然に閉じるため、
// guard の捕捉や `router.replace` での閉じ方は使わない
const fileModalPushedKey = 'fileModalPushed'

export const isFileModalPushed = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.[fileModalPushedKey] === true

// 「戻る」捕捉の判定時点では `history.state` が遷移先のものになっているため、
// 遷移元エントリの目印はここで追跡する
let lastEntryFileModalPushed = isFileModalPushed()

/**
 * ファイルモーダルを開く。
 * 保持すべき forward history がある場合のみ `router.replace` で開き
 * (閉じるときも replace、「戻る」は guard が捕捉する)、
 * それ以外は `router.push` で開いて「戻る」で自然に閉じられるようにする。
 * 既に開いている場合の切り替えは replace で行い、目印は引き継がれる。
 */
export const openFileModal = (
  targetRouter: Router,
  currentRoute: FileModalRouteLocation,
  fileId: string
) => {
  if (!isFileModalRoute(currentRoute.name)) {
    return targetRouter.push(constructFilesPath(fileId))
  }

  const location = {
    path: currentRoute.path,
    query: { ...currentRoute.query, [fileQueryKey]: fileId },
    hash: currentRoute.hash
  }
  const state = window.history.state as {
    back?: string | null
    forward?: string | null
    modalState?: { type?: string }[]
  } | null
  const topModalType = state?.modalState?.at(-1)?.type

  // `?file=` 付きの forward は保持対象にしない
  const forwardRoute = state?.forward
    ? targetRouter.resolve(state.forward)
    : undefined
  const hasNonFileForward =
    forwardRoute !== undefined &&
    !(isFileModalRoute(forwardRoute.name) && getFileQueryId(forwardRoute.query))

  // 入れ子モーダルが最前面のときは、メタデータ取得待ちの場合だけ
  // 既に開いているものとして扱う
  const alreadyFileModalOpen =
    topModalType === 'file' ||
    (topModalType === undefined && !!getFileQueryId(currentRoute.query))

  // 「戻る」先がない状態で replace すると、外部サイトへ離脱したり
  // 「戻る」が無効のままになったりするため push にする
  if (
    alreadyFileModalOpen ||
    (state?.back && topModalType === undefined && hasNonFileForward)
  ) {
    return targetRouter.replace(location)
  }

  return targetRouter.push({
    ...location,
    state: { [fileModalPushedKey]: true }
  })
}

export const constructCloseFileModalLocation = (
  currentRoute: Omit<FileModalRouteLocation, 'name'>
) => {
  const query = { ...currentRoute.query }
  delete query[fileQueryKey]

  return { path: currentRoute.path, query, hash: currentRoute.hash }
}

const getHistoryPosition = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.['position'] as number | undefined

let lastHistoryPosition = getHistoryPosition() ?? 0

type FileModalFromLocation = {
  name?: string | symbol | null
  query: LocationQuery
  fullPath: string
}

// replace で開いたモーダルからの「戻る」かどうか。
// そのまま戻ると前の画面へ移動してしまうため guard が捕捉する。
// 同一 `position` の「戻る」は、Vue Router が `return false` 時に
// さらに1つ前へ突き抜けてしまうため捕捉しない
const isBackInterceptedFileModal = (
  to: { fullPath: string },
  from: FileModalFromLocation,
  position: number | undefined,
  stateCurrentFullPath: string | undefined
) => {
  const fileId = isFileModalRoute(from.name)
    ? getFileQueryId(from.query)
    : undefined

  return (
    !!fileId &&
    !lastEntryFileModalPushed &&
    to.fullPath !== from.fullPath &&
    // popstate では `history.state.current` が遷移先を指す。
    // 一致しない場合は履歴遷移ではない
    to.fullPath === stateCurrentFullPath &&
    position !== undefined &&
    position < lastHistoryPosition
  )
}

// モーダルストアが、捕捉されて元の位置へ戻るまでの間に
// モーダルを閉じてしまわないよう同期をスキップするために使う
export const isBackInterceptedFileModalPopState = (
  event: PopStateEvent,
  currentRoute: FileModalFromLocation,
  targetRouter: Pick<Router, 'resolve'>
) => {
  const current = event.state?.current as string | undefined
  if (!current) return false

  const to = targetRouter.resolve(current)

  return isBackInterceptedFileModal(
    to,
    currentRoute,
    getHistoryPosition(event.state),
    to.fullPath
  )
}

/**
 * replace で開いたファイルモーダルについて「戻る」を捕捉する guard。
 * 遷移をキャンセルして元の履歴位置へ戻させてから、
 * `?file=` を取り除く replace でモーダルだけを閉じる。
 */
export const installFileModalHistoryGuard = (targetRouter: Router) => {
  // import 評価時点では `history.state` が未初期化の場合があるため同期する
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastEntryFileModalPushed = isFileModalPushed()

  let pendingCloseAfterRestore:
    { fromFullPath: string; cancel: () => void } | undefined

  // 復帰前に replace すると「戻る」先のエントリを書き換えてしまうため、
  // 復帰 popstate を確認してから閉じる
  const scheduleCloseAfterRestore = (
    fromFullPath: string,
    closeLocation: ReturnType<typeof constructCloseFileModalLocation>
  ) => {
    if (pendingCloseAfterRestore) return

    const onPopState = (event: PopStateEvent) => {
      pendingCloseAfterRestore = undefined
      window.removeEventListener('popstate', onPopState)

      const current = event.state?.current as string | undefined
      // エンコード表記が fullPath と異なる場合があるため解決後に比較する
      if (!current || targetRouter.resolve(current).fullPath !== fromFullPath) {
        return
      }

      // popstate の配送が終わってから replace する (復帰処理との競合回避)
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
    if (from.matched.length === 0) return true

    const position = getHistoryPosition()
    const stateCurrent = window.history.state?.current as string | undefined
    const stateCurrentFullPath = stateCurrent
      ? targetRouter.resolve(stateCurrent).fullPath
      : undefined

    if (isBackInterceptedFileModal(to, from, position, stateCurrentFullPath)) {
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
      // 復帰前に別のナビゲーションが割り込むと復帰 popstate が来ず、
      // 次の捕捉が無視されてしまうため解除する (捕捉自体の aborted ではしない)
      if (isNavigationFailure(failure, NavigationFailureType.cancelled)) {
        pendingCloseAfterRestore?.cancel()
      }
      return
    }

    // 復帰待ちの間に別の画面への遷移が完了した場合も解除する
    if (
      pendingCloseAfterRestore &&
      to.fullPath !== pendingCloseAfterRestore.fromFullPath
    ) {
      pendingCloseAfterRestore.cancel()
    }

    const position = getHistoryPosition() ?? lastHistoryPosition

    // replace は既存の `history.state` を引き継ぐため、ファイルモーダル
    // 表示エントリかどうかを前提に目印を判定する
    const isFileModalEntry =
      isFileModalRoute(to.name) && !!getFileQueryId(to.query)
    const fileModalPushed = isFileModalEntry && isFileModalPushed()
    lastEntryFileModalPushed = fileModalPushed

    const state = window.history.state as Record<string, unknown> | null
    if (!fileModalPushed && state && isFileModalPushed(state)) {
      // `delete` だと Vue Router 内部の state から復活するため false で上書き
      window.history.replaceState({ ...state, [fileModalPushedKey]: false }, '')
    }

    lastHistoryPosition = position
  })
}
