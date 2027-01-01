import type { Store } from '@traptitech/traq-markdown-it'

import { ref } from 'vue'

import useChannelPath from '/@/composables/useChannelPath'
import { embeddingOrigin } from '/@/lib/apis'
import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

import type { createMarkdownRenderer } from './traq-markdown-it'

const storeProvider: Store = {
  getUser(id) {
    const { usersMap } = useUsersStore()
    return usersMap.value.get(id)
  },
  getChannel(id) {
    const { channelsMap } = useChannelsStore()
    return channelsMap.value.get(id)
  },
  getUserGroup(id) {
    const { userGroupsMap } = useGroupsStore()
    return userGroupsMap.value.get(id)
  },
  getMe() {
    const { detail } = useMeStore()
    return detail.value
  },
  getStampByName(name) {
    const { getStampByName } = useStampsStore()
    return getStampByName(name)
  },
  getUserByName(name) {
    const { findUserByName } = useUsersStore()
    return findUserByName(name)
  },
  generateChannelHref(id) {
    const { channelIdToLink } = useChannelPath()
    return `${embeddingOrigin}${channelIdToLink(id) as string}`
  },
  generateUserHref(id) {
    return `javascript:openUserModal(${encodeURIComponent(JSON.stringify(id))})`
  },
  generateUserGroupHref(id) {
    return `javascript:openGroupModal(${encodeURIComponent(
      JSON.stringify(id)
    )})`
  }
}

let md: ReturnType<typeof createMarkdownRenderer>
let initialization: Promise<void> | undefined
const isReady = ref(false)

const loadMd = async () => {
  if (md) return
  const { createMarkdownRenderer } = await import('./traq-markdown-it')
  md = createMarkdownRenderer(storeProvider, embeddingOrigin)
}

/**
 * Markdown の描画に必要なレンダラーとデータの準備を待つ
 *
 * ユーザー・グループ・チャンネル・スタンプの取得は画面の初期化時に開始しておく
 */
export const prepareMarkdown = () => {
  if (initialization) return initialization

  const { waitForUsers } = useUsersStore()
  const { waitForUserGroups } = useGroupsStore()
  const { waitForChannels } = useChannelsStore()
  const { waitForStamps } = useStampsStore()

  initialization = Promise.all([
    waitForUsers(),
    waitForUserGroups(),
    waitForChannels(),
    waitForStamps(),
    loadMd()
  ]).then(
    () => {
      isReady.value = true
    },
    (error: unknown) => {
      initialization = undefined
      throw error
    }
  )

  return initialization
}

export const renderIfReady = (text: string) =>
  isReady.value ? md.render(text) : undefined

export const render = async (text: string) => {
  await prepareMarkdown()
  return md.render(text)
}

export const renderPreview = async (text: string) => {
  await prepareMarkdown()
  return md.renderPreview(text)
}

export const renderInlineIfReady = (text: string) =>
  isReady.value ? md.renderInline(text) : undefined

export const renderInline = async (text: string) => {
  await prepareMarkdown()
  return md.renderInline(text)
}

export const parse = async (text: string) => {
  await prepareMarkdown()
  return md.parse(text)
}

export const isEmbeddedLink = async (text: string) => {
  await prepareMarkdown()
  return md.isEmbeddedLink(text)
}
