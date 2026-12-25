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

const getHistoryPosition = () =>
  window.history.state?.position as number | undefined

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
 * `popstate` が、guardによってキャンセルされる
 * 「`?file=`付きエントリへのforward遷移」なら、そのファイルIDを返す。
 * モーダルストアが、キャンセルされて元の位置へ戻るまでの間に
 * 一瞬だけモーダルを開かないよう同期をスキップするために使う。
 * `event.state.current` はbaseを除いた遷移先のfullPathなので、
 * パスとクエリもそこから読む (同名クエリは `getFileQueryId` と同じく
 * 最初の値を取る)。ファイルモーダルを表示しないルート
 * (Settings等) へのforwardはguardでキャンセルされないため対象外。
 */
export const getForwardFileModalId = (
  event: PopStateEvent,
  currentFileId: string | undefined
) => {
  const current = event.state?.current as string | undefined
  if (!current) return undefined
  const [path, queryString = ''] = current.split('#')[0]?.split('?') ?? []
  const isFileModalPath =
    path?.startsWith('/channels/') ||
    path?.startsWith('/users/') ||
    path?.startsWith('/clip-folders/')
  const fileId = new URLSearchParams(queryString).get(fileQueryKey) ?? undefined
  if (
    !isFileModalPath ||
    !fileId ||
    fileId === currentFileId ||
    !isForwardHistoryEntry(
      event.state?.position as number | undefined,
      getHistorySequence(event.state)
    )
  ) {
    return undefined
  }
  return fileId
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
  // 初期エントリにもカウンタを載せておく
  if (getHistorySequence() === undefined) {
    stampHistorySequence(lastHistorySequence)
  }

  targetRouter.beforeEach((to, from) => {
    const toFileId = getFileQueryId(to.query)
    if (
      // 初回遷移 (直接表示) は対象外
      from.matched.length > 0 &&
      isFileModalRoute(to.name) &&
      toFileId &&
      toFileId !== getFileQueryId(from.query) &&
      isForwardHistoryEntry(getHistoryPosition(), getHistorySequence())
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
