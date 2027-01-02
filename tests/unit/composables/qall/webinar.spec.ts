import { RoomEvent } from 'livekit-client'

const { join, notices, room, sdk, setCanPublish, setUpCallTests, settle } =
  await vi.hoisted(() => import('./callSetup'))

describe('webinar', () => {
  setUpCallTests()

  const joinWith = async (metadata: string, asWebinar = false) => {
    const joining = sdk.joinRoom('a', asWebinar)
    room(0).metadata = metadata
    await joining
    await settle()
  }

  it.each([
    ['{"isWebinar":true}', true],
    ['{"isWebinar":false}', false],
    ['', false],
    ['null', false],
    ['broken', false]
  ])('is read from the metadata %s', async (metadata, isWebinar) => {
    await joinWith(metadata)
    expect(sdk.isWebinar.value).toBe(isWebinar)

    await sdk.leaveRoom()
    expect(sdk.isWebinar.value).toBe(false)
    expect(sdk.canPublish.value).toBe(false)
    expect(sdk.participants.value).toEqual([])
  })

  it('follows the metadata during the call, but not that of an earlier call', async () => {
    await joinWith('')
    room(0).emit(RoomEvent.RoomMetadataChanged, '{"isWebinar":true}')
    expect(sdk.isWebinar.value).toBe(true)

    await join('b')
    room(0).emit(RoomEvent.RoomMetadataChanged, '{"isWebinar":true}')
    expect(sdk.isWebinar.value).toBe(false)
  })

  it('lists who can speak as LiveKit tells', async () => {
    const other = {
      identity: 'other_device',
      attributes: {},
      permissions: { canPublish: false }
    }
    await joinWith('{"isWebinar":true}')
    room(0).remoteParticipants.set(other.identity, other)
    room(0).emit(RoomEvent.ParticipantConnected, other)
    const me = { identity: 'me_device', isLocal: true, canPublish: true }
    const listed = { identity: 'other_device', isLocal: false }
    expect(sdk.participants.value).toEqual([
      me,
      { ...listed, canPublish: false }
    ])

    other.permissions = { canPublish: true }
    room(0).emit(
      RoomEvent.ParticipantPermissionsChanged,
      { canPublish: false },
      other
    )
    expect(sdk.participants.value).toEqual([
      me,
      { ...listed, canPublish: true }
    ])

    setCanPublish(0, false)
    expect(sdk.participants.value).toEqual([
      { ...me, canPublish: false },
      { ...listed, canPublish: true }
    ])
    expect(notices()).toEqual(['発言権限がなくなりました'])
  })

  it('tells the user when they meant a webinar but joined a call', async () => {
    await joinWith('', true)
    expect(notices()).toEqual([
      '通話がすでに始まっていたため、ウェビナーではなく通常のQallとして参加しました'
    ])
  })

  it.each([
    ['{"isWebinar":true}', true],
    ['', false]
  ])('tells nothing when the call is what they meant', async (m, asWebinar) => {
    await joinWith(m, asWebinar)
    expect(notices()).toEqual([])
  })
})
