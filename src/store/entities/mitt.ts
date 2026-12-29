import type { Stamp } from '@traptitech/traq'

import mitt from 'mitt'

import type { NormalizedChannel } from '/@/lib/channelTree'
import type { StampId } from '/@/types/entity-ids'

export type EntityEventMap = {
  setUser: void
  setUsers: void
  deleteUser: void

  setUserGroup: void
  setUserGroups: void
  deleteUserGroup: void

  setChannels: void
  addChannel: NormalizedChannel
  updateChannel: {
    newChannel: NormalizedChannel
    oldChannel: NormalizedChannel
    oldPath: string
  }
  deleteChannel: void

  setStamp: Stamp
  setStamps: void
  deleteStamp: StampId
}

export const entityMitt = mitt<EntityEventMap>()
