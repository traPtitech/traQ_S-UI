import type { LocationQuery, RouteRecordRaw, Router } from 'vue-router'
import { createRouter, createWebHistory } from 'vue-router'

import { getServerRequestUrl } from '/@/lib/apis'
import { getFirstQuery } from '/@/lib/basic/url'
import { sessionStorageRedirectKey } from '/@/lib/dom/storage'

import { groupManagerRoute } from './groups'
import { redirectRoutes } from './redirects'
import { settingsRoutes } from './settings'

export enum RouteName {
  Index = 'index',
  Channel = 'channel',
  User = 'user',
  Message = 'message',
  File = 'File',
  ClipFolders = 'clip-folders',
  ShareTarget = 'share-target',
  Login = 'login',
  Registration = 'registration',
  ResetPassword = 'reset-password',
  Consent = 'consent',
  Settings = 'settings',
  NotFound = 'not-found'
}

export const constructChannelPath = (path: string) =>
  `/channels/${path}` as const
export const constructUserPath = (name: string) => `/users/${name}` as const
export const constructMessagesPath = (id: string) => `/messages/${id}` as const
export const constructFilesPath = (id: string) => `/files/${id}` as const
export const constructClipFoldersPath = (id: string) =>
  `/clip-folders/${id}` as const

/** ファイルモーダルを表すクエリパラメータ名 (`?file={UUID}`) */
export const fileQueryKey = 'file'

export const getFileQueryId = (query: LocationQuery) =>
  // `?file=` (空文字列) はファイル指定なしとして扱う
  getFirstQuery(query[fileQueryKey]) || undefined

/**
 * 現在のルートの履歴position。
 * 「進む」判定はguardとモーダルストアの双方で必要になるため、
 * 追跡と判定はこのモジュールに集約する。
 */
let lastHistoryPosition =
  (window.history.state?.position as number | undefined) ?? 0

/**
 * 履歴遷移がforward方向かどうかを `history.state.position` の
 * 増減で判定する。push/replaceではguard実行時点で
 * `history.state` はまだ遷移元エントリのものなのでpositionは
 * 増えず、popstateのforwardでのみ増える。
 * モーダル用の `pushState` はpositionを引き継ぐため、同じpositionでも
 * `history.state.current` が遷移先と一致する場合はpopstateとみなす
 * (push/replaceでは遷移元のURLと一致する)。
 */
const isForwardPopNavigation = (
  position: number | undefined,
  current: string | undefined,
  targetFullPath: string
) =>
  position !== undefined &&
  (position > lastHistoryPosition ||
    (position === lastHistoryPosition && current === targetFullPath))

/**
 * `popstate` 専用のforward判定。遷移先は `event.state.current`
 * そのものなので、push/replaceとの区別は不要で
 * positionが現在以上かどうかだけを見ればよい
 * (モーダル用 `pushState` はpositionを引き継ぐため同値も含む)。
 */
const isForwardHistoryPosition = (position: number | undefined) =>
  position !== undefined && position >= lastHistoryPosition

/**
 * `popstate` が、guardによってキャンセルされる
 * 「`?file=`付きエントリへのforward遷移」なら、そのファイルIDを返す。
 * モーダルストアが、キャンセルされて元の位置へ戻るまでの間に
 * 一瞬だけモーダルを開かないよう同期をスキップするために使う。
 * `event.state.current` はbaseを除いた遷移先のfullPathなので、
 * クエリもそこから読む (同名クエリは `getFileQueryId` と同じく
 * 最初の値を取る)。
 */
export const getForwardFileModalId = (
  event: PopStateEvent,
  currentFileId: string | undefined
) => {
  const current = event.state?.current as string | undefined
  if (!current) return undefined
  const queryString = current.split('#')[0]?.split('?')[1] ?? ''
  const fileId = new URLSearchParams(queryString).get(fileQueryKey) ?? undefined
  if (
    !fileId ||
    fileId === currentFileId ||
    !isForwardHistoryPosition(event.state?.position as number | undefined)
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
 */
const installFileModalForwardGuard = (targetRouter: Router) => {
  targetRouter.beforeEach((to, from) => {
    const toFileId = getFileQueryId(to.query)
    if (
      // 初回遷移 (直接表示) は対象外
      from.matched.length > 0 &&
      toFileId &&
      toFileId !== getFileQueryId(from.query) &&
      isForwardPopNavigation(
        window.history.state?.position as number | undefined,
        window.history.state?.current as string | undefined,
        to.fullPath
      )
    ) {
      return false
    }
    return true
  })

  targetRouter.afterEach((_to, _from, failure) => {
    if (!failure) {
      lastHistoryPosition =
        (window.history.state?.position as number | undefined) ??
        lastHistoryPosition
    }
  })
}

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

export const isMessageScrollerRoute = (
  routeName: string | symbol | null | undefined
) => {
  if (typeof routeName !== 'string') return false
  return (
    routeName === RouteName.Channel ||
    routeName === RouteName.User ||
    routeName === RouteName.Message ||
    routeName === RouteName.ClipFolders
  )
}

const MainPage = () => import('/@/views/MainPage.vue')
const SettingsPage = () => import('/@/views/SettingsPage.vue')
const ShareTargetPage = () => import('/@/views/ShareTargetPage.vue')
const AuthPage = () => import('/@/views/AuthPage.vue')
const NotFoundPage = () => import('/@/views/NotFoundPage.vue')

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: RouteName.Index,
    component: MainPage
  },
  {
    path: constructChannelPath(':channel(.*)?'),
    name: RouteName.Channel,
    component: MainPage
  },
  {
    path: constructUserPath(':user'),
    name: RouteName.User,
    component: MainPage
  },
  {
    path: constructMessagesPath(':id'),
    name: RouteName.Message,
    component: MainPage
  },
  {
    path: constructFilesPath(':id'),
    name: RouteName.File,
    component: MainPage
  },
  {
    path: constructClipFoldersPath(':id'),
    name: RouteName.ClipFolders,
    component: MainPage
  },
  groupManagerRoute,
  {
    path: '/settings/:setting?',
    name: RouteName.Settings,
    component: SettingsPage,
    children: settingsRoutes
  },
  {
    path: '/share-target',
    name: RouteName.ShareTarget,
    component: ShareTargetPage
  },
  {
    path: '/login',
    name: RouteName.Login,
    component: AuthPage,
    props: { type: 'login' }
  },
  {
    path: '/registration',
    name: RouteName.Registration,
    component: AuthPage,
    props: { type: 'registration' }
  },
  {
    path: '/consent',
    name: RouteName.Consent,
    component: AuthPage,
    props: { type: 'consent' }
  },
  ...redirectRoutes,
  {
    path: '/:catchAll(.*)',
    name: RouteName.NotFound,
    component: NotFoundPage
  }
]

const routerHistory = createWebHistory(import.meta.env.BASE_URL)

const router = createRouter({
  history: routerHistory,
  routes
})
router.beforeEach((to, _from) => {
  // trailing slashを消す
  if (to.path !== '/' && to.path.endsWith('/')) {
    return { path: to.path.slice(0, -1), query: to.query, hash: to.hash }
  }
  return true
})
installFileModalForwardGuard(router)

// 外部認証を利用してログインして戻ってきたときに、
// 見ようとしていたページにリダイレクトする
const removeSessionStorageRedirect = router.beforeResolve(() => {
  removeSessionStorageRedirect() // 一回確認すればよいため

  const redirectTo = sessionStorage.getItem(sessionStorageRedirectKey)
  if (redirectTo) {
    sessionStorage.removeItem(sessionStorageRedirectKey)

    const serverRequestUrl = getServerRequestUrl(redirectTo)
    if (serverRequestUrl) {
      location.href = serverRequestUrl
      return undefined
    }
    return redirectTo
  }
  return undefined
})

export default router

/**
 * チャンネルパスが変化したときに/channels/～を書き換える
 * @param nowPath 書き換えたいパス
 * @param paths 元のパスとその新しいパス
 * @returns nullのときは書き換え不要、文字列のときはnowPathを書き換えた結果
 */
export const rewriteChannelPath = (
  nowPath: string,
  { oldPath, newPath }: { oldPath: string; newPath: string }
) => {
  const oldFullPath = constructChannelPath(oldPath)

  if (!nowPath.startsWith(oldFullPath)) {
    return null
  }
  const newFullPath = constructChannelPath(newPath)
  return `${newFullPath}${nowPath.slice(oldFullPath.length)}`
}
