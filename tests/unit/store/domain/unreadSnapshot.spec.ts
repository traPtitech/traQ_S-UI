import { addUnread, readEffect } from '/@/store/domain/unread/unreadChannel'
import { classifyArrival } from '/@/store/domain/unread/unreadSnapshot'

const oldest = {
  id: 'b',
  channelId: 'channel',
  createdAt: '2026-01-01T00:00:00.000001Z'
}
const latest = { ...oldest, id: 'd', createdAt: '2026-01-01T00:00:00.000002Z' }
const snapshot = {
  includedThrough: 1,
  receivedThrough: 3,
  entry: {
    channelId: 'channel',
    oldestMessageId: oldest.id,
    count: 2,
    noticeable: false,
    since: oldest.createdAt,
    updatedAt: latest.createdAt
  }
}

it.each([
  { sequence: 1, message: latest, expected: 'ignore' },
  { sequence: 2, message: oldest, expected: 'ignore' },
  { sequence: 2, message: { ...oldest, id: 'a' }, expected: 'add' },
  { sequence: 2, message: { ...oldest, id: 'c' }, expected: 'reconcile' },
  { sequence: 3, message: latest, expected: 'reconcile' },
  { sequence: 4, message: oldest, expected: 'ignore' },
  { sequence: 4, message: latest, expected: 'add' }
])(
  'classifies $message.id at sequence $sequence as $expected',
  ({ sequence, message, expected }) => {
    expect(
      classifyArrival({ message, sequence, noticeable: false }, snapshot)
    ).toBe(expected)
  }
)

it('does not count delayed arrivals before a later read boundary', () => {
  const arrival = { sequence: 4, message: latest, noticeable: true }
  expect(
    classifyArrival(arrival, snapshot, { sequence: 4, until: latest })
  ).toBe('ignore')
  expect(
    classifyArrival(arrival, snapshot, { sequence: 4, until: oldest })
  ).toBe('add')
})

it('preserves the original snapshot and orders equal timestamps by ID', () => {
  const earlier = { ...oldest, id: 'a' }
  const entry = addUnread(snapshot.entry, {
    message: earlier,
    noticeable: true,
    sequence: 4
  })
  expect(entry).toMatchObject({
    oldestMessageId: 'a',
    count: 3,
    noticeable: true,
    updatedAt: latest.createdAt
  })
  expect(readEffect(snapshot.entry, earlier)).toBe('unchanged')
  expect(readEffect(entry, earlier)).toBe('reconcile')
  expect(readEffect(entry, undefined)).toBe('delete')
})
