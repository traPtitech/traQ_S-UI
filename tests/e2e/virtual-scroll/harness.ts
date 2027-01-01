import type { Message } from '@traptitech/traq'

export interface ChannelFixture {
  scenario?: 'flat' | 'tree'
  view?: 'channels' | 'tree' | 'home'
  topics?: boolean
  count?: number
  starredChannelIds?: string[]
  leadingCount?: number
  trailingCount?: number
}

export interface GroupFixture {
  managesAllGroups?: boolean
  path?: string
}

declare global {
  interface Window {
    virtualScrollHarness: {
      ready: Promise<void>
      load: (fixture?: ChannelFixture) => Promise<void>
      setVirtualTimeline: (enabled: boolean) => Promise<void>
      isMonitoring: () => boolean
      setChannelUnread: (id: number) => void
      signalSocketOpen: () => void
      signalSocketReady: () => void
      prefetchChannel: () => void
      receiveMessage: (message: Message) => void
      loadChannel: (entryId?: string, enabled?: boolean) => Promise<void>
      loadMessages: (
        start: number,
        count: number,
        entry?: string
      ) => Promise<void>
      setRetainedId: (id?: string) => Promise<void>
      setMessages: (start: number, count: number) => Promise<void>
      setMessagesActive: (active: boolean) => Promise<void>
      deleteMessage: (id: string) => Promise<void>
      loadGroups: (fixture?: GroupFixture) => Promise<void>
      renameGroup: (id: string, name: string) => Promise<void>
      setTopic: (id: string, topic: string) => Promise<void>
      setVisible: (visible: boolean) => Promise<void>
      setWidth: (width: number) => Promise<void>
      setHeaderHeight: (height: number) => Promise<void>
      setUnread: (count: number) => Promise<void>
    }
  }
}
