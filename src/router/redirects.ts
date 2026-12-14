import type { RouteRecordRedirect, RouteRecordRedirectOption } from 'vue-router'

import { constructGroupPath, groupsPath } from './groups'

const redirects = {
  // TODO: しばらくたったら消す
  '/group-manager': to => {
    const groupId = to.hash.slice(1)

    return {
      path: groupId ? constructGroupPath(groupId) : groupsPath,
      query: to.query,
      hash: ''
    }
  }
} satisfies Record<string, RouteRecordRedirectOption>

export const redirectRoutes: RouteRecordRedirect[] = Object.entries(
  redirects
).map(([path, redirect]) => ({ path, redirect }))
