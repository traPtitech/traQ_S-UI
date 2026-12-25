import type { RouteRecordRaw } from 'vue-router'

import type { UserGroupId } from '/@/types/entity-ids'

export const groupsPath = '/groups'
export const groupListRouteName = 'group-list'
export const groupEditRouteName = 'group-edit'

export const constructGroupPath = (groupId: UserGroupId) =>
  `${groupsPath}/${encodeURIComponent(groupId)}` as const

export const groupManagerRoute = {
  path: groupsPath,
  component: () => import('/@/views/GroupManagerPage.vue'),
  children: [
    {
      path: '',
      name: groupListRouteName,
      component: () => import('/@/components/GroupManager/GroupManagerList.vue')
    },
    {
      path: ':groupId',
      name: groupEditRouteName,
      component: () =>
        import('/@/components/GroupManager/GroupManagerEditor.vue'),
      props: true
    }
  ]
} satisfies RouteRecordRaw
