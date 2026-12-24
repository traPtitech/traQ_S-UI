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
const myId = vi.hoisted(() => ({ value: undefined as string | undefined }))
vi.mock('/@/store/domain/me', () => ({ useMeStore: () => ({ myId }) }))
const rooms = vi.hoisted(() => ({ value: [] as unknown[] }))
vi.mock('/@/store/domain/rooms', () => ({ useRoomsStore: () => ({ rooms }) }))
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: { on: vi.fn() }
}))
vi.mock('/@/store/entities/users', () => ({ useUsersStore: () => ({}) }))
const addErrorToast = vi.hoisted(() => vi.fn())
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast })
}))

describe('useQall', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    myId.value = 'me'
  })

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

  it('counts a person once even when they join from two devices', async () => {
    sdk.value = { tracksMap: ref(new Map()), qallMitt: mitt() }
    const { useQall } = await import('/@/composables/qall/useQall')
    const participants = ['alice', 'bob', 'alice'].map(id => ({ user: { id } }))
    rooms.value = [{ channel: { id: 'channel' }, participants }]

    const { getParticipantUserIds } = useQall()

    expect(getParticipantUserIds('channel')).toEqual(['alice', 'bob'])
    expect(getParticipantUserIds('other')).toEqual([])
  })

  it('shows cards for people, not for effects or the sound of a share', async () => {
    const info = (identity: string, kind: string, source = '') =>
      ({ identity, trackPublication: { kind, source } }) as unknown as TrackInfo
    const tracksMap = ref(
      new Map([
        ['TR_effect', info('soundboard-1', 'audio')],
        ['TR_mic', info('alice', 'audio', 'microphone')],
        ['TR_share', info('alice', 'video', 'screen_share')],
        ['TR_shareAudio', info('alice', 'audio', 'screen_share_audio')],
        ['TR_oldShareAudio', info('alice', 'audio', 'unknown')]
      ])
    )
    sdk.value = {
      tracksMap,
      screenShareTrackSidMap: ref(new Map([['TR_share', 'TR_oldShareAudio']])),
      qallMitt: mitt()
    }
    const { useQall } = await import('/@/composables/qall/useQall')

    expect([...useQall().cardTracksMap.value.keys()]).toEqual([
      'TR_mic',
      'TR_share'
    ])
  })

  it('can join again while the last call is still ending', async () => {
    const joinRoom = vi.fn(async () => true)
    const leaveRoom = vi.fn(() => new Promise(() => undefined))
    sdk.value = {
      tracksMap: ref(new Map()),
      qallMitt: mitt(),
      joinRoom,
      leaveRoom
    }
    const { useQall } = await import('/@/composables/qall/useQall')
    const { joinQall, callingChannel } = useQall()
    await joinQall('a')
    void joinQall('a')
    expect(leaveRoom).toHaveBeenCalledTimes(1)
    expect(callingChannel.value).toBe('')

    await joinQall('b')
    expect(joinRoom).toHaveBeenLastCalledWith('b', false)
    expect(callingChannel.value).toBe('b')
  })

  it('can join after a try made before the user was loaded', async () => {
    const joinRoom = vi.fn(async () => true)
    sdk.value = { tracksMap: ref(new Map()), qallMitt: mitt(), joinRoom }
    const { useQall } = await import('/@/composables/qall/useQall')
    const { joinQall } = useQall()
    myId.value = undefined
    await joinQall('a')
    expect(addErrorToast).toHaveBeenCalledExactlyOnceWith('接続に失敗しました')

    myId.value = 'me'
    await joinQall('a')
    expect(joinRoom).toHaveBeenCalledTimes(1)
  })
})
