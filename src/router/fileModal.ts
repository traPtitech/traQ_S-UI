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
 * 開閉は閲覧履歴に影響させないため、表示できるルートでは原則
 * `openFileModal` がこの遷移先へ `router.replace` する
 * (保持すべきforward historyがない場合のみ `router.push` する)。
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
export const fileModalPushedKey = 'fileModalPushed'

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
 * ファイルモーダルを開く。表示できるルートでは原則、現在の履歴エントリを
 * `?file={UUID}` 付きへ置き換える (`router.replace`) ため、
 * 「進む」側の閲覧履歴 (forward history) は破棄されない。
 * 閉じるときもクエリを取り除く `router.replace` で元のURLへ戻し、
 * 開いている間の「戻る」は guard が捕捉してモーダルだけを閉じる
 * (`installFileModalHistoryGuard`)。
 *
 * ただし保持すべきforward historyが存在しない以下の場合は
 * `router.push` で開き、履歴エントリに目印 (`fileModalPushedKey`) を載せる。
 * 「戻る」でもUI操作 (`popModal`) でも履歴を1つ戻って自然に閉じられ、
 * 閉じた後の「進む」はforward guardでブロックされる。
 * - 新規タブ / PWA起動直後 / 外部サイト遷移直後
 *   (`history.state` の `back` も `forward` もない)。
 *   `replace` だと「戻る」が無効のままになったり外部サイトへ
 *   離脱してしまったりする
 * - 既に他のモーダル (`pushModal`) が開いている。
 *   `pushModal` の時点でforward historyは存在せず、`router.push` で
 *   Vue Routerの `position` が進むため、同一 `position` のエントリへの
 *   「戻る」向けの特別扱いが不要になる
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
  // 既にファイルモーダルが開いている場合の切り替えは
  // 現在のエントリの置き換えでよい (目印は `afterEach` で引き継ぐ)
  const shouldPush =
    !getFileQueryId(currentRoute.query) &&
    topModalType !== 'file' &&
    (topModalType !== undefined || (!state?.back && !state?.forward))
  if (!shouldPush) {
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

const stampHistorySequence = (sequence: number, fileModalPushed = false) => {
  window.history.replaceState(
    {
      ...window.history.state,
      [modalHistorySequenceKey]: sequence,
      ...(fileModalPushed ? { [fileModalPushedKey]: true } : {})
    },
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
  to: { name?: string | symbol | null; query: LocationQuery; fullPath: string },
  currentFileId: string | undefined,
  position: number | undefined,
  sequence: number | undefined,
  stateCurrentFullPath: string | undefined
) => {
  const fileId = getFileQueryId(to.query)
  if (
    !isFileModalRoute(to.name) ||
    !fileId ||
    fileId === currentFileId ||
    // popstateでは `history.state.current` が遷移先を指す。
    // push/replaceでは遷移元を指したままなので、
    // 遷移先と一致しない場合は履歴遷移ではない
    // (pop遷移の完了前に割り込んだ遷移を誤って捕捉しないため)
    to.fullPath !== stateCurrentFullPath ||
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
 * 入れ子モーダルを閉じる「戻る」(同一URLのエントリへ戻る) と、
 * `router.push` で開いたエントリからの「戻る」(自然に閉じる) は対象外。
 * push/replaceでは `history.state` が遷移元のままなので
 * backwardにはならず、リンククリック等の画面遷移は捕捉されない。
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
  sequence: number | undefined,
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
  const to = targetRouter.resolve(current)
  return resolveBlockedForwardFileId(
    to,
    currentFileId,
    getHistoryPosition(event.state),
    getHistorySequence(event.state),
    to.fullPath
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
    getHistorySequence(event.state),
    to.fullPath
  )
}

/**
 * ファイルモーダルの開閉が閲覧履歴に影響しないよう、履歴遷移を
 * 捕捉するguardを登録する。
 *
 * 開閉自体は原則 `router.replace` で行う (`openFileModal` と
 * モーダルストアの `closeModal`) ため、forward historyは破棄されない。
 * その代わり、開いている間の「戻る」は前の画面への移動ではなく
 * モーダルを閉じる操作として捕捉する:
 * 遷移をキャンセルしてVue Routerに元の履歴位置へ戻させ、
 * 戻ったことを確認してから `?file=` を取り除くreplaceで閉じる。
 * 「進む」側のエントリには触れないので、その後の「進む」で
 * 元のforward先へ移動できる。
 * `router.push` で開いたエントリ (`openFileModal` のフォールバック) では
 * 「戻る」で自然に閉じるため捕捉しない。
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
  lastEntryFileModalPushed = isFileModalPushed()

  // 初期エントリにもカウンタを載せておく
  if (getHistorySequence() === undefined) {
    stampHistorySequence(lastHistorySequence)
  }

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
    const sequence = getHistorySequence()
    const stateCurrent = window.history.state?.current as string | undefined
    const stateCurrentFullPath = stateCurrent
      ? targetRouter.resolve(stateCurrent).fullPath
      : undefined

    if (
      resolveBackInterceptedFileId(
        to,
        from,
        position,
        sequence,
        stateCurrentFullPath
      )
    ) {
      scheduleCloseAfterRestore(
        from.fullPath,
        constructCloseFileModalLocation(from)
      )
      return false
    }

    if (
      resolveBlockedForwardFileId(
        to,
        getFileQueryId(from.query),
        position,
        sequence,
        stateCurrentFullPath
      )
    ) {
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
    const sequence = getHistorySequence()
    // `router.push` で開いたファイルモーダルの目印。
    // push完了時は保留フラグから、replace (別ファイルへの切り替えや
    // リダイレクト) では置き換え前のエントリから引き継ぎ、
    // popstateで到達した既存エントリではそのエントリの目印を読む
    const fileModalPushed =
      pendingFileModalPush ||
      isFileModalPushed() ||
      (position === lastHistoryPosition &&
        lastEntryFileModalPushed &&
        isFileModalRoute(to.name) &&
        !!getFileQueryId(to.query))
    pendingFileModalPush = false
    lastEntryFileModalPushed = fileModalPushed
    if (sequence !== undefined) {
      // popstateで到達した既存エントリ
      lastHistoryPosition = position
      lastHistorySequence = sequence
      nextHistorySequence = Math.max(nextHistorySequence, sequence)
      if (fileModalPushed && !isFileModalPushed()) {
        // replaceで目印だけ落ちたエントリへ書き戻す
        stampHistorySequence(sequence, true)
      }
      return
    }
    // Vue Routerのpush/replaceが `history.state` を書き直して
    // カウンタを落としたエントリ。push (positionが増えた) なら
    // 新しいカウンタを発行し、replace (同じposition) なら
    // 置き換え前のエントリのカウンタを引き継ぐ
    stampHistorySequence(
      position > lastHistoryPosition
        ? ++nextHistorySequence
        : lastHistorySequence,
      fileModalPushed
    )
  })
}
