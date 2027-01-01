import { computed, nextTick, shallowRef } from 'vue'
import type { RouteLocationNormalized, RouteRecordRaw } from 'vue-router'
import { createRouter, createWebHistory } from 'vue-router'

import { getServerRequestUrl } from '/@/lib/apis'
import { sessionStorageRedirectKey } from '/@/lib/dom/storage'

import { installFileModalHistoryGuard } from './fileModal'
import { groupManagerRoute } from './groups'
import { redirectRoutes } from './redirects'
import {
  RouteName,
  constructChannelPath,
  constructClipFoldersPath,
  constructFilesPath,
  constructMessagesPath,
  constructUserPath
} from './routes'
import { settingsRoutes } from './settings'

export {
  constructCloseFileModalLocation,
  fileQueryKey,
  isBackInterceptedFileModalPopState,
  getFileQueryId,
  isFileModalPushed,
  isFileModalRoute,
  openFileModal
} from './fileModal'
export {
  RouteName,
  constructChannelPath,
  constructClipFoldersPath,
  constructFilesPath,
  constructMessagesPath,
  constructUserPath
} from './routes'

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

// 遷移先の読み込み中も currentRoute は遷移元を指す。
const pendingRoute = shallowRef<RouteLocationNormalized>()
export const isNavigating = computed(() => pendingRoute.value !== undefined)

router.beforeEach(to => {
  // trailing slashを消す
  if (to.path !== '/' && to.path.endsWith('/')) {
    return { path: to.path.slice(0, -1), query: to.query, hash: to.hash }
  }
})

router.beforeEach(to => {
  pendingRoute.value = to
})

const finishNavigation = async (to: RouteLocationNormalized) => {
  // keep-alive の遷移元が非アクティブになってから認証結果を適用する。
  await nextTick()
  if (pendingRoute.value === to) pendingRoute.value = undefined
}

router.afterEach(finishNavigation)
router.onError((error, to) => {
  finishNavigation(to)

  // onError を登録すると Vue Router がエラーを出力しなくなるため、テレメトリ用にここで記録する。
  // eslint-disable-next-line no-console
  console.error(error)
})

installFileModalHistoryGuard(router)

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
