import type { LocationQuery, Router } from 'vue-router'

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

/**
 * ファイルを開く遷移先を組み立てる。`?file=` でモーダルを表示できる
 * ルートでは現在のパス・既存クエリ・ハッシュを維持して `?file={UUID}` を
 * 付け、それ以外のルート (not-found 等) では `/files/:id` へ遷移する
 * (付けてもモーダルが開かないため)。
 * 開閉は閲覧履歴に影響させないため、表示できるルートでは
 * `openFileModal` がこの遷移先へ `router.replace` する。
 */
export const constructFileModalLocation = (
  currentRoute: {
    name?: string | symbol | null
    path: string
    query: LocationQuery
    hash: string
  },
  fileId: string
) =>
  isFileModalRoute(currentRoute.name)
    ? {
        path: currentRoute.path,
        query: { ...currentRoute.query, [fileQueryKey]: fileId },
        hash: currentRoute.hash
      }
    : constructFilesPath(fileId)

type FileModalRouteLocation = {
  name?: string | symbol | null
  path: string
  query: LocationQuery
  hash: string
}

/**
 * ファイルモーダルを開く。表示できるルートでは現在の履歴エントリを
 * `?file={UUID}` 付きへ置き換える (`router.replace`) ため、
 * 「進む」側の閲覧履歴 (forward history) は破棄されない。
 * 閉じるときもクエリを取り除く `router.replace` で元のURLへ戻し、
 * 開いている間の「戻る」は guard が捕捉してモーダルだけを閉じる
 * (`installFileModalHistoryGuard`)。
 * 表示できないルートでは通常の画面遷移として `/files/:id` へ進む。
 */
export const openFileModal = (
  targetRouter: Router,
  currentRoute: FileModalRouteLocation,
  fileId: string
) => {
  const location = constructFileModalLocation(currentRoute, fileId)
  return isFileModalRoute(currentRoute.name)
    ? targetRouter.replace(location)
    : targetRouter.push(location)
}

/** ファイルモーダルを閉じる遷移先 (現在のURLから `?file=` だけを取り除く) */
export const constructCloseFileModalLocation = (
  currentRoute: Omit<FileModalRouteLocation, 'name'>
) => {
  const query = { ...currentRoute.query }
  delete query[fileQueryKey]
  return { path: currentRoute.path, query, hash: currentRoute.hash }
}

/**
 * 履歴エントリの前後関係を表す単調増加カウンタを載せる
 * `history.state` のキー。
 * モーダル用の `pushState` はVue Routerの `position` を引き継ぐため、
 * 同じ `position` のエントリ同士では `position` だけでは
 * 「戻る」と「進む」を区別できない。URL文字列の比較
 * (エンコード表記ゆれで外れる) に頼らず判定できるよう、
 * エントリを作成するたびにカウンタを進めて `history.state` に載せる。
 * `router.replace` で置き換えたエントリは同じ履歴スロットなので
 * カウンタを引き継ぐ (置き換え前のエントリとの前後関係を保つ)。
 */
export const modalHistorySequenceKey = 'modalHistorySequence'

const getHistoryPosition = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.['position'] as number | undefined

const getHistorySequence = (state: unknown = window.history.state) =>
  (state as Record<string, unknown> | null)?.[modalHistorySequenceKey] as
    number | undefined

/**
 * 現在の履歴エントリの `position` とカウンタ。
 * 「進む」判定はguardとモーダルストアの双方で必要になるため、
 * 追跡と判定はこのモジュールに集約する。
 */
let lastHistoryPosition = getHistoryPosition() ?? 0
let lastHistorySequence = getHistorySequence() ?? 0
let nextHistorySequence = lastHistorySequence

const stampHistorySequence = (sequence: number) => {
  window.history.replaceState(
    { ...window.history.state, [modalHistorySequenceKey]: sequence },
    ''
  )
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastHistorySequence = sequence
  nextHistorySequence = Math.max(nextHistorySequence, sequence)
}

/**
 * モーダル用の `pushState` で新しい履歴エントリを作成する際に
 * 載せるカウンタを発行し、現在のエントリとして追跡する。
 */
export const nextModalHistorySequence = () => {
  const sequence = ++nextHistorySequence
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastHistorySequence = sequence
  return sequence
}

/**
 * 履歴遷移がforward方向かどうかを判定する。
 * guard実行時点で `history.state` が遷移先エントリのものなのは
 * popstateの場合だけで、push/replaceでは遷移元エントリのままなので
 * `position` もカウンタも現在の値と一致し、forwardにはならない。
 * popstateでは、遷移先の `position` が大きいか、同じ `position` で
 * カウンタが大きい場合がforwardである。
 */
const isForwardHistoryEntry = (
  position: number | undefined,
  sequence: number | undefined
) =>
  position !== undefined &&
  (position > lastHistoryPosition ||
    (position === lastHistoryPosition &&
      sequence !== undefined &&
      sequence > lastHistorySequence))

/** 履歴遷移がbackward方向かどうか (`isForwardHistoryEntry` の逆向き) */
const isBackwardHistoryEntry = (
  position: number | undefined,
  sequence: number | undefined
) =>
  position !== undefined &&
  (position < lastHistoryPosition ||
    (position === lastHistoryPosition &&
      sequence !== undefined &&
      sequence < lastHistorySequence))

/**
 * 遷移先が、forward遷移としてキャンセルすべき
 * 「`?file=`付きエントリ」なら、そのファイルIDを返す。
 * guard (`beforeEach`) と `getForwardFileModalId` で
 * 対象ルート・`fileId` 比較・forward判定を共有する。
 */
const resolveBlockedForwardFileId = (
  to: { name?: string | symbol | null; query: LocationQuery },
  currentFileId: string | undefined,
  position: number | undefined,
  sequence: number | undefined
) => {
  const fileId = getFileQueryId(to.query)
  if (
    !isFileModalRoute(to.name) ||
    !fileId ||
    fileId === currentFileId ||
    !isForwardHistoryEntry(position, sequence)
  ) {
    return undefined
  }
  return fileId
}

/**
 * 遷移元が `?file=` 付きエントリで、遷移が「戻る」方向の履歴遷移なら、
 * そのファイルIDを返す。開閉は `router.replace` で行うため
 * `?file=` 付きエントリの前後は閲覧履歴のエントリであり、
 * そのまま戻るとモーダルを閉じる代わりに前の画面へ移動してしまう。
 * guardはこの遷移を捕捉してモーダルだけを閉じる。
 * 入れ子モーダルを閉じる「戻る」(同一URLのエントリへ戻る) は対象外。
 * push/replaceでは `history.state` が遷移元のままなので
 * backwardにはならず、リンククリック等の画面遷移は捕捉されない。
 */
const resolveBackInterceptedFileId = (
  to: { fullPath: string },
  from: {
    name?: string | symbol | null
    query: LocationQuery
    fullPath: string
  },
  position: number | undefined,
  sequence: number | undefined
) => {
  const fileId = isFileModalRoute(from.name)
    ? getFileQueryId(from.query)
    : undefined
  if (
    !fileId ||
    to.fullPath === from.fullPath ||
    !isBackwardHistoryEntry(position, sequence)
  ) {
    return undefined
  }
  return fileId
}

/**
 * `popstate` が、guardによってキャンセルされる
 * 「`?file=`付きエントリへのforward遷移」なら、そのファイルIDを返す。
 * モーダルストアが、キャンセルされて元の位置へ戻るまでの間に
 * 一瞬だけモーダルを開かないよう同期をスキップするために使う。
 * `event.state.current` はbaseを除いた遷移先のfullPathなので、
 * `router.resolve` で解決し、guard (`beforeEach`) と同じ
 * `isFileModalRoute` / `getFileQueryId` で判定する
 * (パス前方一致だと `/users/a/b` のようなNotFoundや、
 * 末尾スラッシュなしの `/channels` でguardと食い違う)。
 * ファイルモーダルを表示しないルート (Settings等) へのforwardは
 * guardでキャンセルされないため対象外。
 */
export const getForwardFileModalId = (
  event: PopStateEvent,
  currentFileId: string | undefined,
  targetRouter: Pick<Router, 'resolve'>
) => {
  const current = event.state?.current as string | undefined
  if (!current) return undefined
  return resolveBlockedForwardFileId(
    targetRouter.resolve(current),
    currentFileId,
    getHistoryPosition(event.state),
    getHistorySequence(event.state)
  )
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
  currentRoute: {
    name?: string | symbol | null
    query: LocationQuery
    fullPath: string
  },
  targetRouter: Pick<Router, 'resolve'>
) => {
  const current = event.state?.current as string | undefined
  if (!current) return undefined
  return resolveBackInterceptedFileId(
    targetRouter.resolve(current),
    currentRoute,
    getHistoryPosition(event.state),
    getHistorySequence(event.state)
  )
}

/**
 * ファイルモーダルの開閉が閲覧履歴に影響しないよう、履歴遷移を
 * 捕捉するguardを登録する。
 *
 * 開閉自体は `router.replace` で行う (`openFileModal` と
 * モーダルストアの `closeModal`) ため、forward historyは破棄されない。
 * その代わり、開いている間の「戻る」は前の画面への移動ではなく
 * モーダルを閉じる操作として捕捉する:
 * 遷移をキャンセルしてVue Routerに元の履歴位置へ戻させ、
 * 戻ったことを確認してから `?file=` を取り除くreplaceで閉じる。
 * 「進む」側のエントリには触れないので、その後の「進む」で
 * 元のforward先へ移動できる。
 *
 * あわせて、ブラウザの「進む」で閉じたファイルモーダルが再び
 * 開かないよう、`?file=`付きエントリへのforward遷移自体を
 * キャンセルする (直接表示や入れ子モーダルのエントリが
 * forward側に残る場合のため)。キャンセルされたpop遷移は
 * Vue Routerが元の履歴位置へ戻すため、履歴の書き換えや
 * 重複エントリは発生しない。
 * ファイルモーダルを表示しないルート (Settings等) への遷移は
 * どちらも捕捉しない。
 */
export const installFileModalHistoryGuard = (targetRouter: Router) => {
  // import評価時点ではcreateWebHistory()前でhistory.stateが未初期化の
  // 場合があるため、登録時点で現在のエントリから追跡値を同期する
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastHistorySequence = getHistorySequence() ?? lastHistorySequence
  nextHistorySequence = Math.max(nextHistorySequence, lastHistorySequence)

  // 初期エントリにもカウンタを載せておく
  if (getHistorySequence() === undefined) {
    stampHistorySequence(lastHistorySequence)
  }

  // 「戻る」捕捉後の復帰待ちが二重に登録されないようにする
  let isCloseAfterRestorePending = false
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
    if (isCloseAfterRestorePending) return
    isCloseAfterRestorePending = true
    const onPopState = (event: PopStateEvent) => {
      window.removeEventListener('popstate', onPopState)
      isCloseAfterRestorePending = false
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
    window.addEventListener('popstate', onPopState)
  }

  // 同一positionのエントリへの「戻る」をreplaceリダイレクトで
  // 閉じる際、そのリダイレクト遷移自体を再捕捉しないための目印
  let pendingRedirectCloseFullPath: string | undefined

  targetRouter.beforeEach((to, from) => {
    // 初回遷移 (直接表示) は対象外
    if (from.matched.length === 0) return true

    if (pendingRedirectCloseFullPath === to.fullPath) {
      pendingRedirectCloseFullPath = undefined
      return true
    }

    const position = getHistoryPosition()
    const sequence = getHistorySequence()

    if (resolveBackInterceptedFileId(to, from, position, sequence)) {
      const closeLocation = constructCloseFileModalLocation(from)
      if (position === lastHistoryPosition) {
        // 同一positionのエントリへの「戻る」(入れ子モーダルの上に
        // ファイルを開いた場合等) は、キャンセルしてもVue Routerが
        // 元の位置へ戻さず、逆方向へ1つ戻してしまう
        // (deltaが0のpopでは方向を判別できないため)。
        // 代わりに「戻る」先のエントリを閉じた状態のURLへ
        // replaceリダイレクトしてモーダルだけを閉じる。
        // この場合forward側に `?file=` 付きエントリが残るが、
        // 「進む」では下のforwardキャンセルで再表示されない
        pendingRedirectCloseFullPath =
          targetRouter.resolve(closeLocation).fullPath
        return { ...closeLocation, replace: true, force: true }
      }
      scheduleCloseAfterRestore(from.fullPath, closeLocation)
      return false
    }

    if (
      resolveBlockedForwardFileId(
        to,
        getFileQueryId(from.query),
        position,
        sequence
      )
    ) {
      return false
    }
    return true
  })

  targetRouter.afterEach((to, _from, failure) => {
    if (pendingRedirectCloseFullPath === to.fullPath) {
      pendingRedirectCloseFullPath = undefined
    }
    if (failure) return
    const position = getHistoryPosition() ?? lastHistoryPosition
    const sequence = getHistorySequence()
    if (sequence !== undefined) {
      // popstateで到達した既存エントリ
      lastHistoryPosition = position
      lastHistorySequence = sequence
      nextHistorySequence = Math.max(nextHistorySequence, sequence)
      return
    }
    // Vue Routerのpush/replaceが `history.state` を書き直して
    // カウンタを落としたエントリ。push (positionが増えた) なら
    // 新しいカウンタを発行し、replace (同じposition) なら
    // 置き換え前のエントリのカウンタを引き継ぐ
    stampHistorySequence(
      position > lastHistoryPosition
        ? ++nextHistorySequence
        : lastHistorySequence
    )
  })
}
