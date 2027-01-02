import type { UserGroup } from '@traptitech/traq'

import type { NormalizedChannel } from '/@/lib/channelTree'
import { rootChannelId } from '/@/lib/channelTree'

import type { ChannelFixture } from './harness'

const pad = (index: number) => String(index).padStart(4, '0')
export const flatId = (index: number) => `flat-${pad(index)}`
export const groupId = (index: number) => `group-${pad(index)}`
export const childId = (index: number) => `child-${pad(index)}`
export const trailingId = (index: number) => `trailing-${pad(index)}`

export const createGroups = (): UserGroup[] =>
  Array.from({ length: 1200 }, (_, index) => ({
    id: groupId(index),
    name: `Group ${pad(index)}`,
    description: '',
    type: '',
    icon: '',
    members: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    admins: index % 2 === 0 ? ['me'] : []
  }))

export const longTopic =
  'This is a long topic with a project description and links to related documentation. '.repeat(
    5
  )

export const topics = [
  '',
  'Short description',
  '[wiki](https://example.invalid) | Channel description and related documents',
  longTopic
]

const channel = (
  id: string,
  overrides: Partial<NormalizedChannel> = {}
): NormalizedChannel => ({
  id,
  name: id,
  parentId: rootChannelId,
  children: [],
  archived: false,
  force: false,
  topic: '',
  ...overrides
})

export const createChannels = ({
  scenario = 'flat',
  count = 1200,
  topics: withTopics = true,
  leadingCount = 0,
  trailingCount = 300
}: ChannelFixture): NormalizedChannel[] => {
  if (scenario === 'flat') {
    return Array.from({ length: count }, (_, i) =>
      channel(flatId(i), {
        name: `channel-${pad(i)}`,
        topic: withTopics ? topics[i % topics.length] : ''
      })
    )
  }

  const children = Array.from({ length: count }, (_, i) =>
    channel(childId(i), {
      parentId: 'branch',
      name: `child-${pad(i)}`,
      topic: withTopics ? topics[i % topics.length] : '',
      children: i === 0 ? ['grandchild'] : []
    })
  )

  return [
    ...Array.from({ length: leadingCount }, (_, i) =>
      channel(`leading-${pad(i)}`, {
        name: `0-leading-${pad(i)}`,
        topic: withTopics ? topics[i % topics.length] : ''
      })
    ),

    channel('branch', {
      name: 'a-branch',
      children: children.map(c => c.id),
      topic: withTopics ? 'Parent topic' : ''
    }),

    ...children,
    channel('grandchild', { parentId: childId(0), topic: 'Grandchild topic' }),

    ...Array.from({ length: trailingCount }, (_, i) =>
      channel(trailingId(i), {
        name: `z-trailing-${pad(i)}`,
        topic: withTopics ? topics[i % topics.length] : ''
      })
    )
  ]
}
