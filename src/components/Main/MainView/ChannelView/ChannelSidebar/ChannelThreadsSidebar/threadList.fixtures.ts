import type { Message, ThreadChannel, User } from '@traptitech/traq'

import type { UnreadChannelState } from '/@/store/domain/subscription'

export const mockThreadParentChannelId = '10000000-0000-4000-8000-000000000001'

export const mockThreadUsers: User[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    name: 'alice',
    displayName: 'ありす',
    iconFileId: '60000000-0000-4000-8000-000000000001',
    bot: false,
    state: 1,
    updatedAt: '2026-10-01T00:00:00Z'
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    name: 'bob',
    displayName: '表示名がとても長いユーザーの折り返し確認用',
    iconFileId: '60000000-0000-4000-8000-000000000002',
    bot: false,
    state: 1,
    updatedAt: '2026-10-01T00:00:00Z'
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    name: 'charlie',
    displayName: 'ちゃーりー',
    iconFileId: '60000000-0000-4000-8000-000000000003',
    bot: false,
    state: 1,
    updatedAt: '2026-10-01T00:00:00Z'
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    name: 'diana',
    displayName: 'だいあな',
    iconFileId: '60000000-0000-4000-8000-000000000004',
    bot: false,
    state: 1,
    updatedAt: '2026-10-01T00:00:00Z'
  }
]

export const mockThreads: ThreadChannel[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000001',
    archived: false,
    creatorId: '20000000-0000-4000-8000-000000000001',
    name: '次回のミーティング'
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000002',
    archived: false,
    creatorId: '20000000-0000-4000-8000-000000000002',
    name: 'サイドバーのデザイン相談'
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000003',
    archived: false,
    creatorId: '20000000-0000-4000-8000-000000000003',
    name: '動作確認メモ'
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000004',
    archived: false,
    creatorId: '20000000-0000-4000-8000-000000000002',
    name: 'タイトルが長いスレッドをサイドバーに表示したときの省略と折り返しを確認するための相談'
  },
  {
    id: '30000000-0000-4000-8000-000000000005',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000005',
    archived: false,
    creatorId: '20000000-0000-4000-8000-000000000004',
    name: 'リリース後の振り返り'
  },
  {
    id: '30000000-0000-4000-8000-000000000006',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000006',
    archived: true,
    creatorId: '20000000-0000-4000-8000-000000000001',
    name: '今日アーカイブしたミーティング'
  },
  {
    id: '30000000-0000-4000-8000-000000000007',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000007',
    archived: true,
    creatorId: '20000000-0000-4000-8000-000000000002',
    name: '解決済みの不具合相談'
  },
  {
    id: '30000000-0000-4000-8000-000000000008',
    parentChannelId: '10000000-0000-4000-8000-000000000001',
    parentMessageId: '40000000-0000-4000-8000-000000000008',
    archived: true,
    creatorId: '20000000-0000-4000-8000-000000000004',
    name: '終了したイベントの準備'
  }
]

const mockParentMessages: Pick<
  Message,
  'id' | 'userId' | 'content' | 'createdAt'
>[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    userId: '20000000-0000-4000-8000-000000000001',
    content:
      '次回のミーティングで相談したいことがあるので、議題をまとめましょう。',
    createdAt: '2026-10-29T08:30:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    userId: '20000000-0000-4000-8000-000000000001',
    content:
      'サイドバーの案を見比べて、タイトルと本文の見え方を確認したいです。',
    createdAt: '2026-10-29T08:35:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    userId: '20000000-0000-4000-8000-000000000001',
    content:
      '気づいたことがあれば、このスレッドに動作確認のメモを残してください。',
    createdAt: '2026-10-29T08:40:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    userId: '20000000-0000-4000-8000-000000000001',
    content: 'PR出しました\nhttps://github.com/traPtitech/traQ/pull/3620',
    createdAt: '2026-10-29T08:42:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000006',
    userId: '20000000-0000-4000-8000-000000000001',
    content: 'ミーティングの記録と次回までに進める作業をここにまとめます。',
    createdAt: '2026-10-29T08:44:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000007',
    userId: '20000000-0000-4000-8000-000000000001',
    content: '同じ手順で再現するか、確認した結果を教えてください。',
    createdAt: '2026-10-29T08:46:00.000Z'
  },
  {
    id: '40000000-0000-4000-8000-000000000008',
    userId: '20000000-0000-4000-8000-000000000001',
    content:
      'イベント準備の分担と当日までの進捗をこのスレッドで共有しましょう。',
    createdAt: '2026-10-29T08:48:00.000Z'
  }
]

const mockThreadUnreadStates = {
  '30000000-0000-4000-8000-000000000001': { count: 3, noticeable: true },
  '30000000-0000-4000-8000-000000000002': { count: 2, noticeable: false },
  '30000000-0000-4000-8000-000000000004': { count: 120, noticeable: false },
  '30000000-0000-4000-8000-000000000005': { count: 1, noticeable: true },
  '30000000-0000-4000-8000-000000000006': { count: 2, noticeable: false }
}

export const mockThreadUnreadChannels: UnreadChannelState[] = Object.entries(
  mockThreadUnreadStates
).map(([channelId, unread]) => ({
  channelId,
  ...unread,
  since: '2026-10-29T09:00:00.000Z',
  updatedAt: '2026-10-29T09:00:00.000Z',
  oldestMessageId: channelId.replace(/^3/, '5')
}))

export const mockThreadParentMessages: Message[] = mockParentMessages.map(
  message => ({
    ...message,
    channelId: mockThreadParentChannelId,
    threadId:
      mockThreads.find(thread => thread.parentMessageId === message.id)?.id ??
      null,
    updatedAt: message.createdAt,
    pinned: false,
    stamps: []
  })
)
