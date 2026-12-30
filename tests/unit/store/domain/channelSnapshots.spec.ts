import { ref } from 'vue'

import { createPinia } from 'pinia'

import type { TimelineState } from '/@/lib/timeline/timeline'
import { useChannelSnapshots } from '/@/store/domain/channelSnapshots'

const { messages } = vi.hoisted(() => ({
  messages: new Map<string, { channelId: string }>()
}))

const myId = ref<string | undefined>('user')
vi.mock('/@/store/domain/me', () => ({ useMeStore: () => ({ myId }) }))

vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ messagesMap: { value: messages } })
}))

const state = (ids: string[]): TimelineState => ({
  ids,
  hasOlder: false,
  hasNewer: false,
  synchronized: true,
  loading: null,
  failed: null
})

describe('channel snapshots', () => {
  beforeEach(() => {
    messages.clear()
    myId.value = 'user'
  })

  it('ログアウト後は以前のスナップショットを復元しない', () => {
    const snapshots = useChannelSnapshots(createPinia())
    messages.set('1', { channelId: 'a' })
    snapshots.remember('a', state(['1']))
    myId.value = undefined
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('末尾の30件だけを復元し、途中の投稿が回収されたら利用しない', () => {
    const snapshots = useChannelSnapshots(createPinia())
    const ids = Array.from({ length: 50 }, (_, i) => String(i))
    for (const id of ids) messages.set(id, { channelId: 'a' })

    snapshots.remember('a', state(ids))
    expect(snapshots.restore('a')).toEqual({
      ids: ids.slice(-30),
      hasOlder: true
    })
    messages.delete('25')
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('未同期の表示や過去ログの途中で最新ページを上書きしない', () => {
    const snapshots = useChannelSnapshots(createPinia())
    messages.set('1', { channelId: 'a' })
    snapshots.remember('a', state(['1']))
    snapshots.remember('a', { ...state([]), hasNewer: true })
    snapshots.remember('a', { ...state([]), synchronized: false })
    expect(snapshots.restore('a')?.ids).toEqual(['1'])

    snapshots.remember('a', state([]))
    expect(snapshots.restore('a')).toBeUndefined()
  })

  it('30チャンネルを超えたら最後の利用が最も古いものを破棄する', () => {
    const snapshots = useChannelSnapshots(createPinia())

    for (let i = 0; i < 30; i++) {
      const id = String(i)
      messages.set(id, { channelId: id })
      snapshots.remember(id, state([id]))
    }

    snapshots.restore('0')
    snapshots.remember('30', state(['30']))
    expect(snapshots.restore('0')?.ids).toEqual(['0'])
    expect(snapshots.restore('1')).toBeUndefined()
  })
})
