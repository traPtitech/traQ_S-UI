import { ConnectionState, RoomEvent, Track } from 'livekit-client'

const {
  at,
  createLocalScreenTracks,
  defer,
  fake,
  getUserMedia,
  join,
  microphone,
  publishedTracks,
  room,
  sdk,
  setUpCallTests,
  settle,
  shareTracks,
  toast
} = await vi.hoisted(() => import('./callSetup'))

describe('the media sent to a call', () => {
  setUpCallTests()

  it.each([
    ['camera', () => sdk.addCameraTrack(), getUserMedia],
    [
      'screen share',
      () => sdk.addScreenShareTrack(),
      vi.mocked(createLocalScreenTracks)
    ]
  ])('starts one %s at a time', async (_, start, request) => {
    await join('a')
    request.mockClear()
    request.mockReturnValueOnce(new Promise(() => undefined) as never)
    void start()

    await expect(start()).resolves.toBe(false)

    expect(request).toHaveBeenCalledTimes(1)
  })

  describe('when another track failed to be published again in a reconnect', () => {
    /** LiveKitは、公開し直しを待っていた公開も失敗させる */
    const failWaiting = () =>
      room(0).localParticipant.publishTrack.mockRejectedValueOnce(
        new Error('another track could not be published')
      )

    it.each([
      ['the reconnect', false],
      ['unmuting', true]
    ])('publishes the microphone again on %s', async (_, isMuted) => {
      await join('a')
      if (isMuted) await sdk.toggleMicTrack()
      const { localParticipant } = room(0)
      const [track] = publishedTracks()
      if (!track) throw new Error('The microphone is not published')
      await localParticipant.unpublishTrack(track, false)
      failWaiting()

      if (isMuted) await sdk.toggleMicTrack()
      else room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(publishedTracks()).toEqual([track])
      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('publishes the microphone that was being started', async () => {
      const joining = sdk.joinRoom('a')
      failWaiting()
      await joining
      await settle()

      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('publishes the camera and the screen share', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      failWaiting()
      await expect(sdk.addCameraTrack()).resolves.toBeTruthy()

      shareTracks()
      failWaiting()
      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('does not publish a track again that was stopped meanwhile', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockClear()
      const waiting = defer()
      publishTrack.mockImplementationOnce(async () => {
        await waiting.promise
        throw new Error('another track could not be published')
      })
      const starting = sdk.addCameraTrack()
      await vi.waitFor(() => expect(publishTrack).toHaveBeenCalled())

      await sdk.stopCamera()
      waiting.resolve()

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  describe('when a reconnect begins while a track is being published', () => {
    /** 次の公開を、再接続の始まりで失敗させる */
    const cutOff = () => {
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockClear()
      publishTrack.mockImplementationOnce(async () => {
        room(0).state = ConnectionState.Reconnecting
        throw new Error('publish rejected by a reconnect')
      })
      return publishTrack
    }
    const reconnect = async () => {
      room(0).state = ConnectionState.Connected
      room(0).emit(RoomEvent.Reconnected)
      await settle()
    }
    /** つながるまで、やり直しも諦めもしていないか */
    const expectWaiting = async (publishTrack: unknown) => {
      await settle()
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }

    it.each([['starting'], ['unmuting'], ['publishing again']])(
      'publishes the microphone after it when %s',
      async operation => {
        await join('a')
        const [track] = publishedTracks()
        if (!track) throw new Error('The microphone is not published')
        const { localParticipant } = room(0)
        if (operation === 'starting')
          await localParticipant.unpublishTrack(track)
        else {
          if (operation === 'unmuting') await sdk.toggleMicTrack()
          await localParticipant.unpublishTrack(track, false)
        }
        await settle()
        const publishTrack = cutOff()

        if (operation === 'publishing again')
          room(0).emit(RoomEvent.Reconnected)
        else void sdk.toggleMicTrack()
        await expectWaiting(publishTrack)
        await reconnect()

        expect(publishedTracks().map(t => t.stopped)).toEqual([false])
        expect(sdk.isMicOn.value).toBe(true)
        expect(sdk.isMicStarting.value).toBe(false)
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('publishes the camera after it', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      const publishTrack = cutOff()
      const starting = sdk.addCameraTrack()
      await expectWaiting(publishTrack)
      await reconnect()

      await expect(starting).resolves.toBeTruthy()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it.each([
      ['comes back', RoomEvent.Reconnected, ConnectionState.Connected],
      ['is lost', RoomEvent.Disconnected, ConnectionState.Disconnected]
    ])(
      'leaves no listener behind when the connection %s',
      async (_, event, state) => {
        await join('a')
        const events = [RoomEvent.Reconnected, RoomEvent.Disconnected]
        const target = room(0)
        const countListeners = () => events.map(e => target.listenerCount(e))
        const before = countListeners()
        getUserMedia.mockResolvedValueOnce({
          getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
        })
        const publishTrack = cutOff()
        const starting = sdk.addCameraTrack()
        await expectWaiting(publishTrack)
        expect(countListeners()).toEqual(before.map(n => n + 1))

        target.state = state
        target.emit(event)
        await starting

        expect(countListeners()).toEqual(before)
      }
    )

    it('does not publish the camera stopped while waiting', async () => {
      await join('a')
      getUserMedia.mockResolvedValueOnce({
        getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
      })
      const publishTrack = cutOff()
      const starting = sdk.addCameraTrack()
      await expectWaiting(publishTrack)
      await sdk.stopCamera()
      await reconnect()

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('tells at once that LiveKit stopped the camera', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
      room(0).state = ConnectionState.Reconnecting
      const { publishTrack } = room(0).localParticipant
      publishTrack.mockImplementationOnce(async track => {
        track.stop()
        throw new Error('publishing rejected as engine not connected')
      })

      await expect(sdk.addCameraTrack()).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledOnce()
    })

    describe('that also drops the video of the share being started', () => {
      const setUp = async () => {
        await join('a')
        const [video, audio] = shareTracks()
        const { publishTrack } = room(0).localParticipant
        const publish = publishTrack.getMockImplementation()
        // 映像を公開したら、音声の公開は再接続の始まりで失敗する
        publishTrack.mockImplementationOnce(async track => {
          const published = await publish?.(track)
          cutOff()
          return published
        })
        const starting = sdk.addScreenShareTrack()
        await vi.waitFor(() =>
          expect(room(0).state).toBe(ConnectionState.Reconnecting)
        )
        await room(0).localParticipant.unpublishTrack(video, false)
        return { video, audio, publishTrack, publish, starting }
      }

      it('publishes the video again and goes on', async () => {
        const { video, audio, starting } = await setUp()
        await reconnect()

        await expect(starting).resolves.toBe(true)
        await settle()
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(publishedTracks()).toEqual(
          expect.arrayContaining([video, audio])
        )
        expect(room(0).localParticipant.attributes).toEqual({
          [video.sid ?? '']: audio.sid
        })
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      })

      it('tells once when the video cannot be published again', async () => {
        const { video, audio, publishTrack, publish, starting } = await setUp()
        publishTrack.mockImplementation(async track => {
          if (track === video) throw new Error('timeout')
          return publish?.(track)
        })
        onTestFinished(() => {
          if (publish) publishTrack.mockImplementation(publish)
        })
        await reconnect()

        await expect(starting).resolves.toBe(false)
        expect(sdk.isScreenSharing.value).toBe(false)
        expect([video.stopped, audio.stopped]).toEqual([true, true])
        expect(room(0).localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast.mock.calls).toEqual([
          ['再接続で映像を共有できなかったため、共有を止めました']
        ])
      })
    })

    it('gives up when the call ends instead', async () => {
      await join('a')
      const [video] = shareTracks()
      const publishTrack = cutOff()
      const starting = sdk.addScreenShareTrack()
      await expectWaiting(publishTrack)
      room(0).state = ConnectionState.Disconnected
      room(0).emit(RoomEvent.Disconnected)

      await expect(starting).resolves.toBe(false)
      expect(publishTrack).toHaveBeenCalledOnce()
      expect(video.stopped).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('tells that LiveKit stopped the microphone and the camera in a long reconnect', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    await sdk.addCameraTrack()
    for (const track of publishedTracks()) {
      await room(0).localParticipant.unpublishTrack(track, false)
      track.stop()
    }

    room(0).emit(RoomEvent.Reconnected)
    await settle()

    expect(sdk.isMicOn.value).toBe(false)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(toast.addErrorToast.mock.calls.flat().sort()).toEqual([
      '再接続でマイクを共有できなかったため、マイクをオフにしました',
      '再接続で映像を共有できなかったため、共有を止めました'
    ])
    // 止められたトラックは使えないので、ボタンから用意し直す
    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('keeps the media of tracks LiveKit republishes after a reconnect', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)
    const { localParticipant } = room(0)
    const micTrack = Array.from(localParticipant.trackPublications.values())
      .map(p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track)
      .find(t => t.kind === 'audio' && t.source === Track.Source.Microphone)

    const oldVideoSid = video.sid ?? ''
    await room(0).republishAllTracks()

    expect(processor.stopped).toBe(false)
    expect(cameraTrack.stopped).toBe(false)
    // 加工したマイクを取り直さず、そのまま公開し直す
    expect(micTrack?.restartTrack).not.toHaveBeenCalled()
    // 新しいSIDで画面共有の映像と音声の対応を送り直す
    expect(video.sid).not.toBe(oldVideoSid)
    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    )
    expect(sdk.screenShareTrackSidMap.value.get(video.sid ?? '')).toBe(
      audio.sid
    )
    await sdk.toggleMicTrack()
    expect(micTrack?.mute).toHaveBeenCalledOnce()

    await sdk.stopCamera()
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    await sdk.stopScreenShare()
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(
      Array.from(localParticipant.trackPublications.values()).map(
        p => (p as { source: string }).source
      )
    ).toEqual([Track.Source.Microphone])
  })

  it('keeps showing and can stop video LiveKit could not republish', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await sdk.addCameraTrack(undefined, 'blur')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const processor = at(fake.FakeProcessor.instances, 0)
    const { localParticipant } = room(0)
    const videoTracks = Array.from(
      localParticipant.trackPublications.values(),
      p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
    ).filter(t => t.kind === 'video' || t === audio)

    // 公開し直しに失敗すると、止めずに外したままになる
    for (const track of videoTracks) {
      await localParticipant.unpublishTrack(track, false)
    }
    expect(sdk.isCameraOn.value).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(true)

    await sdk.stopCamera()
    expect(sdk.isCameraOn.value).toBe(false)
    expect(processor.stopped).toBe(true)
    expect(cameraTrack.stopped).toBe(true)
    await sdk.stopScreenShare()
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })
})
