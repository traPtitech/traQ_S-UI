import { RoomEvent, Track } from 'livekit-client'

const {
  at,
  createLocalScreenTracks,
  defer,
  fake,
  getUserMedia,
  join,
  joinGranted,
  microphone,
  microphoneContexts,
  notices,
  publishedTracks,
  room,
  sdk,
  setCanPublish,
  setUpCallTests,
  settle,
  toast
} = await vi.hoisted(() => import('./callSetup'))

describe('the speaking permission in a call', () => {
  setUpCallTests()

  const granted = '発言権限が付与されました。マイクをオンにすると話せます'
  const revoked = '発言権限がなくなりました'

  it('releases the microphone when the speaking permission is revoked', async () => {
    const microphoneTrack = new fake.FakeTrack('audio')
    getUserMedia.mockImplementation(async () => ({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    }))
    await join('a')
    const micContext = at(microphoneContexts(), 0)

    setCanPublish(0, false)

    expect(sdk.canPublish.value).toBe(false)
    expect(sdk.isMicOn.value).toBe(false)
    expect(microphoneTrack.stopped).toBe(true)
    await vi.waitFor(() => expect(micContext.closed).toBe(true))
    expect(fake.log).toContain('room1.unpublish audio')
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
  })

  it('leaves the microphone to the user when speaking comes back after LiveKit withdrew it', async () => {
    await join('a')
    const { trackPublications } = room(0).localParticipant
    await room(0).localParticipant.unpublishTrack(at(publishedTracks(), 0))
    expect(sdk.isMicOn.value).toBe(false)

    setCanPublish(0, false)
    setCanPublish(0, true)
    await settle()
    expect(trackPublications.size).toBe(0)
    expect(getUserMedia).toHaveBeenCalledOnce()

    await sdk.toggleMicTrack()
    expect(trackPublications.size).toBe(1)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('tells when speaking is allowed or not, and nothing about other permissions', async () => {
    await join('a')
    setCanPublish(0, true)
    expect(notices()).toEqual([])

    setCanPublish(0, false)
    setCanPublish(0, false)
    expect(notices()).toEqual([revoked])
    toast.addToast.mockReturnValueOnce(7)
    setCanPublish(0, true)
    expect(notices()).toEqual([revoked, granted])
    // 付与のすぐ後に外されたら、付与の知らせを残さない
    setCanPublish(0, false)
    expect(toast.addToast).toHaveBeenLastCalledWith(
      { type: 'info', text: revoked, timeout: 10000 },
      7
    )

    room(0).emit(
      RoomEvent.ParticipantPermissionsChanged,
      { canPublish: false },
      { identity: 'other_device', permissions: { canPublish: true } }
    )
    expect(notices()).toHaveLength(3)
  })

  it('takes the notice away when the call ends', async () => {
    await join('a')
    toast.addToast.mockReturnValueOnce(7).mockReturnValueOnce(8)
    setCanPublish(0, false)
    setCanPublish(0, true)
    expect(toast.deleteToast).not.toHaveBeenCalled()

    await sdk.leaveRoom()
    expect(toast.deleteToast.mock.calls).toEqual([[8]])

    await join('b')
    setCanPublish(1, false)
    expect(toast.addToast).toHaveBeenLastCalledWith(
      { type: 'info', text: revoked, timeout: 10000 },
      undefined
    )
  })

  it('stops the video when the speaking permission is revoked', async () => {
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await join('a')
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)

    setCanPublish(0, false)

    await vi.waitFor(() =>
      expect(room(0).localParticipant.trackPublications.size).toBe(0)
    )
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('stops the microphone and the screen share before withdrawing them on revoke', async () => {
    const source = new fake.FakeTrack('audio')
    getUserMedia.mockImplementation(async () => ({
      getTracks: () => [source],
      getAudioTracks: () => [source]
    }))
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const withdrawing = defer()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await withdrawing.promise
      await unpublish?.(track, stop)
    })

    setCanPublish(0, false)

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(source.stopped).toBe(true)
    await vi.waitFor(() =>
      expect(at(microphoneContexts(), 0).closed).toBe(true)
    )
    withdrawing.resolve()
    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.size).toBe(0)
    )
  })

  it('stops video LiveKit could not republish when speaking is revoked', async () => {
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await join('a')
    await sdk.addCameraTrack(undefined, 'blur')
    const { localParticipant } = room(0)
    const published = Array.from(
      localParticipant.trackPublications.values(),
      p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
    ).find(t => t.kind === 'video')
    if (!published) throw new Error('camera is not published')
    await localParticipant.unpublishTrack(published, false)

    setCanPublish(0, false)

    await vi.waitFor(() => expect(cameraTrack.stopped).toBe(true))
    expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
  })

  it('withdraws the screen share audio left without its video when speaking is revoked', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    // 公開し直しに失敗した映像は、止めずに外したままになる
    await localParticipant.unpublishTrack(video, false)

    setCanPublish(0, false)

    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.size).toBe(0)
    )
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('does not publish a microphone revoked while it is acquired', async () => {
    const [first, second] = [microphone(), microphone()]
    const [oldTrack, newTrack] = [first, second].map(m => m.getAudioTracks()[0])
    const answers = [defer<typeof first>(), defer<typeof first>()]
    answers.forEach(({ promise }) =>
      getUserMedia.mockImplementationOnce(() => promise)
    )
    await join('a')
    expect(getUserMedia).toHaveBeenCalledTimes(1)

    setCanPublish(0, false)
    expect(sdk.isMicStarting.value).toBe(false)
    setCanPublish(0, true)
    const starting = sdk.toggleMicTrack()
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
    answers[0]?.resolve(first)
    await settle()
    expect(oldTrack?.stopped).toBe(true)
    expect(sdk.isMicStarting.value).toBe(true)

    answers[1]?.resolve(second)
    await starting
    expect(newTrack?.stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(1)
    expect(microphoneContexts().filter(c => !c.closed)).toHaveLength(1)
  })

  it('withdraws a microphone revoked while it is published', async () => {
    const publishing = defer()
    const joining = sdk.joinRoom('a')
    room(0).publishGate = publishing.promise
    await joining
    const { localParticipant } = room(0)
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalled()
    )

    setCanPublish(0, false)
    publishing.resolve()
    await settle()

    expect(localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
    expect(microphoneContexts().every(c => c.closed)).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('does not prepare the microphone from the button without the speaking permission', async () => {
    await join('a')
    setCanPublish(0, false)
    await vi.waitFor(() =>
      expect(room(0).localParticipant.trackPublications.size).toBe(0)
    )

    await sdk.toggleMicTrack()

    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(room(0).localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
  })

  it('does not speak on its own when the permission is granted before the join finishes', async () => {
    const publications = await joinGranted()

    expect(sdk.canPublish.value).toBe(true)
    expect(notices()).toEqual([granted])
    expect(getUserMedia).not.toHaveBeenCalled()

    await sdk.toggleMicTrack()
    expect(publications.size).toBe(1)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it.each([
    ['microphone', () => sdk.toggleMicTrack()],
    ['camera', () => sdk.addCameraTrack()],
    ['screen', () => sdk.addScreenShareTrack()]
  ])(
    'does not start the %s without the permission to speak',
    async (_, start) => {
      const joining = sdk.joinRoom('a')
      room(0).localParticipant.permissions.canPublish = false
      await joining
      await settle()
      expect(getUserMedia).not.toHaveBeenCalled()

      await start()

      expect(getUserMedia).not.toHaveBeenCalled()
      expect(createLocalScreenTracks).not.toHaveBeenCalled()
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '権限がありません'
      )
    }
  )
})
