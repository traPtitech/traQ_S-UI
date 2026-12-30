import type { ThreadChannelDetail } from '/@/store/entities/threads'

type ThreadFixture = Pick<
  ThreadChannelDetail,
  'id' | 'parentId' | 'parentMessageId'
> &
  Partial<ThreadChannelDetail>

export const createThreadDetail = (
  thread: ThreadFixture
): ThreadChannelDetail => ({
  name: 'discussion',
  creatorId: 'creator',
  archived: false,
  force: false,
  topic: '',
  children: [],
  ...thread
})
