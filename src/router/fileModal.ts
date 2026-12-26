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
 * ブラウザの「進む」で閉じたファイルモーダルが再び開かないよう、
 * `?file=`付きエントリへの履歴遷移 (forward) 自体をキャンセルする
 * guardを登録する。
 * キャンセルされたpop遷移はVue Routerが元の履歴位置へ戻すため、
 * 履歴の書き換えや重複エントリは発生しない。
 * ファイルモーダルを表示しないルート (Settings等) へのforwardは
 * キャンセルしない。
 */
export const installFileModalForwardGuard = (targetRouter: Router) => {
  // import評価時点ではcreateWebHistory()前でhistory.stateが未初期化の
  // 場合があるため、登録時点で現在のエントリから追跡値を同期する
  lastHistoryPosition = getHistoryPosition() ?? lastHistoryPosition
  lastHistorySequence = getHistorySequence() ?? lastHistorySequence
  nextHistorySequence = Math.max(nextHistorySequence, lastHistorySequence)

  // 初期エントリにもカウンタを載せておく
  if (getHistorySequence() === undefined) {
    stampHistorySequence(lastHistorySequence)
  }

  targetRouter.beforeEach((to, from) => {
    if (
      // 初回遷移 (直接表示) は対象外
      from.matched.length > 0 &&
      resolveBlockedForwardFileId(
        to,
        getFileQueryId(from.query),
        getHistoryPosition(),
        getHistorySequence()
      )
    ) {
      return false
    }
    return true
  })

  targetRouter.afterEach((_to, _from, failure) => {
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
