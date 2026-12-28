import type { RouteLocationNormalizedLoaded } from 'vue-router'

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

export const constructThreadLocationFromDraft = (
  route: Pick<RouteLocationNormalizedLoaded, 'query' | 'hash'>,
  parentPath: string | null,
  threadId: string
) => {
  const query = { ...route.query }
  delete query['parent-message']
  delete query['message']

  return {
    path: constructChannelPath(
      parentPath ? `${parentPath}/${threadId}` : threadId
    ),
    query,
    hash: route.hash
  }
}
