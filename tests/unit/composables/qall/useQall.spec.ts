import { ref } from 'vue'

import mitt from 'mitt'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'

const sdk = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({
  useLiveKitSDK: () => sdk.value
}))
const { clearParticipantVolumes } = vi.hoisted(() => ({
  clearParticipantVolumes: vi.fn()
}))
vi.mock('/@/composables/qall/useQallVolume', () => ({
  clearParticipantVolumes
}))
const settings = vi.hoisted(() => ({
  restoringPromise: Promise.resolve(),
  isTtsEnabled: { value: true }
}))
vi.mock('/@/store/app/rtcSettings', () => ({ useRtcSettings: () => settings }))
const volumes = vi.hoisted(() => ({ restoringPromise: Promise.resolve() }))
vi.mock('/@/store/app/userVolume', () => ({ useUserVolume: () => volumes }))
const tts = vi.hoisted(() => ({ addQueue: vi.fn(), stop: vi.fn() }))
vi.mock('/@/store/app/tts', () => ({ useTts: () => tts }))
const myId = vi.hoisted(() => ({ value: undefined as string | undefined }))
vi.mock('/@/store/domain/me', () => ({ useMeStore: () => ({ myId }) }))
const rooms = vi.hoisted(() => ({ value: [] as unknown[] }))
vi.mock('/@/store/domain/rooms', () => ({ useRoomsStore: () => ({ rooms }) }))
const messageListeners = vi.hoisted(
  () => new Map<string, (event: unknown) => void>()
)
vi.mock('/@/store/entities/messages', () => ({
  messageMitt: {
    on: (name: string, listener: (event: unknown) => void) => {
      messageListeners.set(name, listener)
    }
  }
}))
vi.mock('/@/store/entities/users', () => ({
  useUsersStore: () => ({
    usersMap: { value: new Map([['alice', { displayName: 'Alice' }]]) }
  })
}))
const { addErrorToast, addInfoToast, addToast } = vi.hoisted(() => ({
  addErrorToast: vi.fn(),
  addInfoToast: vi.fn(),
  addToast: vi.fn()
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast, addInfoToast, addToast })
}))

const changeParticipantRole = vi.hoisted(() => vi.fn())
vi.mock('/@/lib/apis', () => ({ default: { changeParticipantRole } }))

describe('useQall', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    myId.value = 'me'
    settings.restoringPromise = Promise.resolve()
    volumes.restoringPromise = Promise.resolve()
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
    const { cardTracksMap, isScreenShareAudio } = useQall()

    expect([...cardTracksMap.value.keys()]).toEqual(['TR_mic', 'TR_share'])
    expect(
      [...tracksMap.value]
        .filter(([sid, track]) => isScreenShareAudio(sid, track as TrackInfo))
        .map(([sid]) => sid)
    ).toEqual(['TR_shareAudio', 'TR_oldShareAudio'])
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

  it.each([
    ['leaving', false],
    ['being disconnected', true]
  ])('drops what belongs to the call when %s', async (_, isDisconnected) => {
    const qallMitt = mitt<{ disconnected: void }>()
    sdk.value = {
      tracksMap: ref(new Map()),
      qallMitt,
      joinRoom: async () => true,
      leaveRoom: () => new Promise(() => undefined)
    }
    const { useQall } = await import('/@/composables/qall/useQall')
    const { joinQall, leaveQall, callingChannel, isSubView } = useQall()
    await joinQall('a')
    isSubView.value = true
    expect(tts.stop).not.toHaveBeenCalled()
    expect(clearParticipantVolumes).not.toHaveBeenCalled()

    if (isDisconnected) qallMitt.emit('disconnected')
    else void leaveQall()
    expect(callingChannel.value).toBe('')
    expect(isSubView.value).toBe(false)
    expect(tts.stop).toHaveBeenCalledOnce()
    expect(clearParticipantVolumes).toHaveBeenCalledOnce()
    expect(addErrorToast.mock.calls).toEqual(
      isDisconnected ? [['通話から切断されました']] : []
    )
  })

  describe('changing the speaking permission', () => {
    const success = { data: { results: [{ status: 'success' }] } }
    const confirm = vi.fn(() => true)
    const setUp = async () => {
      sdk.value = {
        tracksMap: ref(new Map()),
        participants,
        qallMitt: mitt(),
        joinRoom: async () => true,
        leaveRoom: async () => undefined
      }
      const { useQall } = await import('/@/composables/qall/useQall')
      const qall = useQall()
      await qall.joinQall('a')
      return qall
    }
    const device = '_0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3c'
    const participants = ref<{ identity: string; canPublish: boolean }[]>([])
    const setSpeakers = (...ids: string[]) => {
      participants.value = ['me', 'alice', 'bob'].map(id => ({
        identity: `${id}${device}`,
        canPublish: ids.includes(id)
      }))
    }

    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      vi.stubGlobal('confirm', confirm)
      changeParticipantRole.mockReset().mockResolvedValue(success)
      setSpeakers('me', 'alice')
    })
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it.each([true, false])('asks the server for %s once', async canPublish => {
      const { changeSpeakingPermission, pendingSpeakingPermissionUserIds } =
        await setUp()

      const changing = changeSpeakingPermission('alice', canPublish)
      void changeSpeakingPermission('alice', canPublish)
      expect([...pendingSpeakingPermissionUserIds.value]).toEqual(['alice'])
      await changing

      expect(changeParticipantRole).toHaveBeenCalledExactlyOnceWith(
        'a',
        [{ users: [{ userId: 'alice', canPublish }] }],
        { timeout: 10000 }
      )
      expect(pendingSpeakingPermissionUserIds.value.size).toBe(0)
      expect(confirm).not.toHaveBeenCalled()
      expect(addToast).not.toHaveBeenCalled()
    })

    it('confirms before leaving nobody in the call who can speak', async () => {
      setSpeakers('me')
      const { changeSpeakingPermission } = await setUp()

      confirm.mockReturnValueOnce(false)
      await changeSpeakingPermission('me', false)
      expect(confirm).toHaveBeenCalledOnce()
      expect(changeParticipantRole).not.toHaveBeenCalled()

      await changeSpeakingPermission('me', false)
      expect(changeParticipantRole).toHaveBeenCalledOnce()
    })

    it.each([
      [
        'nobody could speak anymore',
        () =>
          Promise.reject(
            Object.assign(new Error(), {
              isAxiosError: true,
              response: {
                data: {
                  message:
                    'at least one active user must keep the speaking permission'
                }
              }
            })
          ),
        '発言権限を持つ人が1人もいなくなるため、外せません'
      ],
      [
        'the request fails',
        () =>
          Promise.reject(
            Object.assign(new Error(), {
              isAxiosError: true,
              response: { data: { message: 'forbidden' } }
            })
          ),
        '発言権限の変更に失敗しました'
      ],
      [
        'the server does not answer in time',
        () =>
          Promise.reject(Object.assign(new Error(), { isAxiosError: true })),
        '発言権限を変更できたか確認できませんでした。参加者の一覧を確認してください'
      ],
      [
        'some devices are not updated yet',
        async () => ({
          data: { results: [{ status: 'success' }, { status: 'error' }] }
        }),
        '発言権限の変更を、まだ反映できていない端末があります'
      ]
    ])('tells the user when %s', async (_, respond, message) => {
      changeParticipantRole.mockImplementationOnce(respond)
      const { changeSpeakingPermission, pendingSpeakingPermissionUserIds } =
        await setUp()

      await changeSpeakingPermission('alice', false)

      expect(addToast).toHaveBeenCalledExactlyOnceWith({
        type: 'error',
        text: message,
        timeout: 10000
      })
      expect(pendingSpeakingPermissionUserIds.value.size).toBe(0)
    })

    it('tells nothing about a call that was left', async () => {
      let fail: (e: Error) => void = () => undefined
      changeParticipantRole.mockReturnValueOnce(
        new Promise((_, reject) => (fail = reject))
      )
      const { changeSpeakingPermission, leaveQall, joinQall } = await setUp()
      const changing = changeSpeakingPermission('alice', true)
      await leaveQall()
      await joinQall('b')

      fail(new Error('timeout'))
      await changing

      expect(addToast).not.toHaveBeenCalled()
    })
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

  it('reads aloud what others post to the channel of the call', async () => {
    sdk.value = {
      tracksMap: ref(new Map()),
      qallMitt: mitt(),
      joinRoom: async () => true
    }
    const { useQall } = await import('/@/composables/qall/useQall')
    const post = (channelId: string, userId: string) =>
      messageListeners.get('addMessage')?.({
        message: { channelId, userId, content: 'hello' }
      })
    post('a', 'alice')
    await useQall().joinQall('a')
    onTestFinished(() => {
      settings.isTtsEnabled.value = true
    })

    post('b', 'alice')
    post('a', 'me')
    settings.isTtsEnabled.value = false
    post('a', 'alice')
    expect(tts.addQueue).not.toHaveBeenCalled()

    settings.isTtsEnabled.value = true
    post('a', 'alice')
    expect(tts.addQueue).toHaveBeenCalledExactlyOnceWith({
      channelId: 'a',
      userDisplayName: 'Alice',
      text: 'hello'
    })
  })

  describe('when joining', () => {
    const setUp = async (joinRoom: () => Promise<boolean>) => {
      sdk.value = { tracksMap: ref(new Map()), qallMitt: mitt(), joinRoom }
      const { useQall } = await import('/@/composables/qall/useQall')
      return useQall()
    }

    it('tells the user when it fails, and can try again', async () => {
      vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
      const joinRoom = vi
        .fn(async () => true)
        .mockRejectedValueOnce(new Error('timeout'))
      const { joinQall, callingChannel } = await setUp(joinRoom)

      await joinQall('a')
      expect(callingChannel.value).toBe('')
      expect(addErrorToast).toHaveBeenCalledExactlyOnceWith(
        'Qallへの参加に失敗しました'
      )

      await joinQall('a')
      expect(callingChannel.value).toBe('a')
    })

    it('is not in a call it left before connecting', async () => {
      const { joinQall, callingChannel } = await setUp(async () => false)

      await joinQall('a')

      expect(callingChannel.value).toBe('')
      expect(addErrorToast).not.toHaveBeenCalled()
    })

    it('does not join twice at once', async () => {
      let connect: (joined: boolean) => void = () => undefined
      const joinRoom = vi.fn(
        () => new Promise<boolean>(resolve => (connect = resolve))
      )
      const { joinQall } = await setUp(joinRoom)
      const joining = joinQall('a')
      await vi.waitFor(() => expect(joinRoom).toHaveBeenCalled())

      await joinQall('b')
      connect(true)
      await joining

      expect(joinRoom).toHaveBeenCalledTimes(1)
    })
  })

  describe('while the settings are not restored', () => {
    const setUp = async () => {
      const joinRoom = vi.fn(async () => true)
      sdk.value = { tracksMap: ref(new Map()), qallMitt: mitt(), joinRoom }
      const { useQall } = await import('/@/composables/qall/useQall')
      return { joinRoom, ...useQall() }
    }

    it.each([
      ['settings', settings],
      ['volumes of the participants', volumes]
    ])('joins only after the %s are restored', async (_, store) => {
      let restore: () => void = () => undefined
      store.restoringPromise = new Promise(resolve => {
        restore = resolve
      })
      const { joinQall, joinRoom, callingChannel } = await setUp()
      const joining = joinQall('a')
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(joinRoom).not.toHaveBeenCalled()

      restore()
      await joining
      expect(callingChannel.value).toBe('a')
      expect(addToast).not.toHaveBeenCalled()
    })

    it('tells the user when another tab keeps them from being restored', async () => {
      vi.useFakeTimers()
      onTestFinished(() => void vi.useRealTimers())
      settings.restoringPromise = new Promise(() => undefined)
      const { joinQall, joinRoom, callingChannel } = await setUp()
      const joining = joinQall('a')
      await vi.runAllTimersAsync()
      await joining

      expect(joinRoom).not.toHaveBeenCalled()
      expect(callingChannel.value).toBe('')
      expect(addToast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ type: 'error' })
      )

      settings.restoringPromise = Promise.resolve()
      await joinQall('a')
      expect(callingChannel.value).toBe('a')
    })

    it.each([
      ['settings', settings, volumes],
      ['volumes of the participants', volumes, settings]
    ])(
      'waits for the rest when the %s cannot be read',
      async (_, broken, pending) => {
        vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
        broken.restoringPromise = Promise.reject(new Error('broken'))
        let restore: () => void = () => undefined
        pending.restoringPromise = new Promise(resolve => {
          restore = resolve
        })
        const { joinQall, joinRoom, callingChannel } = await setUp()
        const joining = joinQall('a')
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(joinRoom).not.toHaveBeenCalled()

        restore()
        await joining
        expect(callingChannel.value).toBe('a')
        expect(addInfoToast).toHaveBeenCalledOnce()
      }
    )

    it('does not join when one cannot be read and the other never ends', async () => {
      vi.useFakeTimers()
      onTestFinished(() => void vi.useRealTimers())
      settings.restoringPromise = Promise.reject(new Error('broken'))
      volumes.restoringPromise = new Promise(() => undefined)
      const { joinQall, joinRoom } = await setUp()
      const joining = joinQall('a')
      await vi.runAllTimersAsync()
      await joining

      expect(joinRoom).not.toHaveBeenCalled()
      expect(addToast).toHaveBeenCalledOnce()
    })

    it('joins with the initial settings when they cannot be read', async () => {
      vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
      settings.restoringPromise = Promise.reject(new Error('broken'))
      const { joinQall, callingChannel } = await setUp()
      await joinQall('a')

      expect(callingChannel.value).toBe('a')
      expect(addInfoToast).toHaveBeenCalledOnce()
    })
  })
})
