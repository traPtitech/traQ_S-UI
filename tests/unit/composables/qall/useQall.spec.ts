import { ref } from 'vue'

import mitt from 'mitt'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const sdk = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => sdk.value
}))
vi.mock('/@/composables/qall/useQallVolume', () => ({
  clearParticipantVolumes: vi.fn()
}))
vi.mock('/@/store/app/rtcSettings', () => ({ useRtcSettings: () => ({}) }))
vi.mock('/@/store/app/tts', () => ({
  useTts: () => ({ addQueue: vi.fn() })
}))
vi.mock('/@/store/domain/me', () => ({ useMeStore: () => ({}) }))
vi.mock('/@/store/domain/rooms', () => ({ useRoomsStore: () => ({}) }))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: vi.fn() }
}))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: () => ({}) }))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => ({}) }))

describe('useQall', () => {
  it('follows the enlarged track instead of holding an old one', async () => {
    const tracksMap = ref(new Map<string, TrackInfo>())
    sdk.value = { tracksMap, qallMitt: mitt() }
    const { useQall } = await import('/@/composables/qall/useQall')
    const { selectedSid, selectedTrack } = useQall()
    const before = { identity: 'before' } as TrackInfo
    const after = { identity: 'after' } as TrackInfo

    tracksMap.value.set('TR_v', before)
    selectedSid.value = 'TR_v'
    expect(selectedTrack.value).toEqual(before)

    // 再接続で受け取り直すと、同じSIDで別のトラックになる
    tracksMap.value.delete('TR_v')
    expect(selectedTrack.value).toBeUndefined()
    tracksMap.value.set('TR_v', after)
    expect(selectedTrack.value).toEqual(after)
  })
})
