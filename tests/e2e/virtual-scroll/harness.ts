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
      isMonitoring: () => boolean
      load: (fixture?: ChannelFixture) => Promise<void>
      loadChannel: (entryId?: string) => Promise<void>
      loadMessages: (
        start: number,
        count: number,
        entry?: string
      ) => Promise<void>
      setRetainedId: (id?: string) => Promise<void>
      setMessages: (start: number, count: number) => Promise<void>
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
