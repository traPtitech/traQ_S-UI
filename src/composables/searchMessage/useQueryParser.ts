import type { DMChannel, User, UserGroup } from '@traptitech/traq'

import type { Ref } from 'vue'

import { setFallbackForNullishOrOnError } from '/@/lib/basic/fallback'
import { channelIdToPathString } from '/@/lib/channel'
import type { NormalizedChannel } from '/@/lib/channelTree'
import type { StoreForParser } from '/@/lib/searchMessage/parserBase'
import { createQueryParser } from '/@/lib/searchMessage/queryParser'
import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useUsersStore } from '/@/store/entities/users'
import type { PrimaryViewInformation } from '/@/store/ui/mainView'
import { useMainViewStore } from '/@/store/ui/mainView'
import type {
  ChannelId,
  DMChannelId,
  UserGroupId,
  UserId
} from '/@/types/entity-ids'

import useChannelPath from '../useChannelPath'

const getStoreForParser = ({
  primaryView,
  channelsMap,
  dmChannelsMap,
  userIdToDmChannelIdMap,
  usersMap,
  me,
  channelPathStringToId,
  fetchUserByName,
  fetchUserGroupByName
}: {
  primaryView: Ref<PrimaryViewInformation>
  channelsMap: Ref<ReadonlyMap<ChannelId, NormalizedChannel>>
  dmChannelsMap: Ref<ReadonlyMap<DMChannelId, DMChannel>>
  userIdToDmChannelIdMap: Ref<ReadonlyMap<UserId, DMChannelId>>
  usersMap: Ref<ReadonlyMap<UserId, User>>
  me: Ref<User | undefined>
  channelPathStringToId: (path: string) => ChannelId | undefined
  fetchUserByName: (param: { userName: string }) => Promise<User | undefined>
  fetchUserGroupByName: (param: {
    userGroupName: string
  }) => Promise<UserGroup | undefined>
}): StoreForParser => {
  const getMyUserName = () => me.value?.name
  const getMyUserId = () => me.value?.id

  const userIdToDmChannelId = (userId: UserId): DMChannelId | undefined => {
    return userIdToDmChannelIdMap.value.get(userId)
  }

  const channelIdToPath = (channelId: ChannelId): string | undefined => {
    return channelIdToPathString(channelId, channelsMap.value)
  }

  const userNameToId = async (
    userName: string
  ): Promise<UserId | undefined> => {
    const user = await fetchUserByName({ userName })
    return user?.id
  }

  const userGroupNameToId = async (
    userGroupName: string
  ): Promise<UserGroupId | undefined> => {
    const group = await fetchUserGroupByName({ userGroupName })
    return group?.id
  }

  const getCurrentChannelId = () => {
    return primaryView.value.type === 'channel' ||
      primaryView.value.type === 'dm' ||
      primaryView.value.type === 'thread'
      ? primaryView.value.channelId
      : undefined
  }

  const userNameToDmChannelId = async (
    userName: string
  ): Promise<DMChannelId | undefined> => {
    const id = await userNameToId(userName)
    if (!id) return undefined
    return userIdToDmChannelId(id)
  }

  const getCurrentChannelPathOrUserName = () => {
    const channelId = getCurrentChannelId()
    if (!channelId) return undefined
    if (primaryView.value.type === 'thread') {
      return `#${channelId}`
    }

    const path = channelIdToPath(channelId)
    if (path) return `#${path}`

    const userId = dmChannelsMap.value.get(channelId)?.userId
    if (!userId) return undefined

    const userName = usersMap.value.get(userId)?.name
    if (userName) return `@${userName}`
  }

  const getMyDmChannelId = () => {
    const myUserId = getMyUserId()
    if (!myUserId) return undefined
    return userIdToDmChannelId(myUserId)
  }

  const channelPathToId = (path: string) =>
    setFallbackForNullishOrOnError(undefined).exec(() =>
      channelPathStringToId(path)
    )

  return {
    channelPathToId,
    userNameToDmChannelId,
    userNameToId,
    userGroupNameToId,
    getCurrentChannelPathOrUserName,
    getCurrentChannelId,
    getMyDmChannelId,
    getMyUserName,
    getMyUserId
  }
}

const useQueryParser = () => {
  const { channelsMap, dmChannelsMap, userIdToDmChannelIdMap } =
    useChannelsStore()
  const { channelPathStringToId } = useChannelPath()
  const { primaryView } = useMainViewStore()
  const { fetchUserByName, usersMap } = useUsersStore()
  const { fetchUserGroupByName } = useGroupsStore()
  const { detail: me } = useMeStore()
  const parseQuery = createQueryParser(
    getStoreForParser({
      primaryView,
      channelsMap,
      dmChannelsMap,
      userIdToDmChannelIdMap,
      usersMap,
      me,
      channelPathStringToId,
      fetchUserByName,
      fetchUserGroupByName
    })
  )

  return { parseQuery }
}

export default useQueryParser
