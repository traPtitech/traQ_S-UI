import { ConnectionState, RoomEvent, Track } from 'livekit-client'

const {
  createLocalScreenTracks,
  defer,
  failToPublish,
  fake,
  getUserMedia,
  join,
  room,
  sdk,
  setUpCallTests,
  settle,
  shareTracks,
  toast
} = await vi.hoisted(() => import('./callSetup'))

describe('the screen share of a call', () => {
  setUpCallTests()

  it('sends nothing about a pairing when a share without sound ends', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([video] as never)
    await sdk.addScreenShareTrack()

    video.end()
    await settle()

    expect(sdk.isScreenSharing.value).toBe(false)
    expect(room(0).localParticipant.setAttributes).not.toHaveBeenCalled()
  })

  it('stops the screen share audio when the browser ends the video', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''

    // ブラウザの「共有を停止」では、LiveKitが映像だけ止めて取り下げる
    await localParticipant.unpublishTrack(video)

    expect(audio.stopped).toBe(true)
    await vi.waitFor(() =>
      expect(localParticipant.trackPublications.has(audio.sid ?? '')).toBe(
        false
      )
    )
    await vi.waitFor(() =>
      expect(localParticipant.attributes[videoSid]).toBeUndefined()
    )
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('stops the screen share audio even if withdrawing it fails', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()

    // 映像の取り下げの中で、音声を取り下げる
    fake.faults.target = { op: 'unpublishTrack', index: 1, mode: 'reject' }
    await room(0).localParticipant.unpublishTrack(video)
    await settle()

    expect(fake.faults.fired).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('stays silent when the screen to share is not chosen', async () => {
    await join('a')
    vi.mocked(createLocalScreenTracks).mockRejectedValueOnce(
      new DOMException('Permission denied', 'NotAllowedError')
    )

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(sdk.isScreenShareStarting.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('tells when the system does not allow capturing the screen', async () => {
    await join('a')
    vi.mocked(createLocalScreenTracks).mockRejectedValueOnce(
      new DOMException('Permission denied by system', 'NotAllowedError')
    )

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'スクリーン共有に失敗しました'
    )
  })

  it('stops the screen share audio stopped before its attribute is set', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    const attribute = defer()
    room(0).setAttributesGate = attribute.promise

    const starting = sdk.addScreenShareTrack()
    await vi.waitFor(() => expect(sdk.isScreenSharing.value).toBe(true))
    await vi.waitFor(() =>
      expect(fake.log.filter(l => l === 'room1.publish audio')).toHaveLength(2)
    )

    // 属性の更新が返ってこなくても、止めた時点で音声も止まる
    await sdk.stopScreenShare()
    expect(audio.stopped).toBe(true)
    attribute.resolve()
    await expect(starting).resolves.toBe(true)
    await settle()

    expect(audio.sid).toBeDefined()
    expect(
      room(0).localParticipant.trackPublications.has(audio.sid ?? '')
    ).toBe(false)
    expect(fake.log).toContain(
      `room1.setAttributes ${JSON.stringify({ [video.sid ?? '']: '' })}`
    )
  })

  it('gives up a screen share ended while another video is being published', async () => {
    await join('a')
    const publishing = defer()
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    getUserMedia.mockResolvedValue({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    const startingCamera = sdk.addCameraTrack()
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    )
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    const sharing = sdk.addScreenShareTrack()
    await settle()

    video.end()

    expect(audio.stopped).toBe(true)
    expect(sdk.isScreenShareStarting.value).toBe(false)
    publishing.resolve()
    await expect(startingCamera).resolves.toBeTruthy()
    await expect(sharing).resolves.toBe(false)
    expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('pairing of a remote screen share', () => {
    const sharer = (videoSid: string, audioSid: string) => ({
      identity: 'other_device',
      attributes: { [videoSid]: audioSid }
    })
    const share = (
      event: RoomEvent.TrackSubscribed | RoomEvent.TrackUnsubscribed,
      participant: ReturnType<typeof sharer>
    ) => {
      const [[videoSid, audioSid] = []] = Object.entries(participant.attributes)
      for (const [kind, trackSid] of [
        ['video', videoSid],
        ['audio', audioSid]
      ]) {
        const track = { kind }
        const held = event === RoomEvent.TrackSubscribed ? track : undefined
        const publication = { kind, trackSid, track: held }
        room(0).emit(event, track, publication, participant)
      }
    }
    const pairs = () => Object.fromEntries(sdk.screenShareTrackSidMap.value)

    it.each([true, false])(
      'comes back when only this side reconnects (microphone: %s)',
      async canPublish => {
        const joining = sdk.joinRoom('a')
        room(0).localParticipant.permissions.canPublish = canPublish
        await joining
        const other = sharer('TR_v', 'TR_a')
        room(0).remoteParticipants.set(other.identity, other)
        room(0).emit(RoomEvent.ParticipantConnected, other)
        share(RoomEvent.TrackSubscribed, other)
        expect(pairs()).toEqual({ TR_v: 'TR_a' })

        // 属性は変わらないので、変更は届かない
        share(RoomEvent.TrackUnsubscribed, other)
        expect(pairs()).toEqual({})
        room(0).emit(RoomEvent.Reconnected)
        share(RoomEvent.TrackSubscribed, other)

        expect(pairs()).toEqual({ TR_v: 'TR_a' })
      }
    )

    it('follows a share that was replaced while reconnecting', async () => {
      await join('a')
      const before = sharer('TR_v', 'TR_a')
      room(0).remoteParticipants.set(before.identity, before)
      room(0).emit(RoomEvent.ParticipantConnected, before)
      share(RoomEvent.TrackSubscribed, before)

      share(RoomEvent.TrackUnsubscribed, before)
      const after = sharer('TR_v2', 'TR_a2')
      room(0).remoteParticipants.set(after.identity, after)
      room(0).emit(RoomEvent.Reconnected)
      share(RoomEvent.TrackSubscribed, after)

      expect(pairs()).toEqual({ TR_v2: 'TR_a2' })
    })

    it('is read for participants who were sharing before the join', async () => {
      const joining = sdk.joinRoom('a')
      const other = sharer('TR_v', 'TR_a')
      room(0).remoteParticipants.set(other.identity, other)
      await joining
      share(RoomEvent.TrackSubscribed, other)

      expect(pairs()).toEqual({ TR_v: 'TR_a' })
    })
  })

  it.each([
    ['the microphone of someone else', 'TR_v', 'TR_mic'],
    ['only tracks of someone else', 'TR_share', 'TR_mic']
  ])(
    'ignores a pair a participant wrote with %s',
    async (_, videoSid, audioSid) => {
      await join('a')
      const writer = {
        identity: 'writer_device',
        attributes: { [videoSid]: audioSid }
      }
      const other = { identity: 'other_device', attributes: {} }
      for (const participant of [writer, other]) {
        room(0).remoteParticipants.set(participant.identity, participant)
      }
      room(0).emit(
        RoomEvent.ParticipantAttributesChanged,
        writer.attributes,
        writer
      )
      const publish = (kind: string, trackSid: string, owner: object) => {
        const track = { kind }
        const publication = { kind, trackSid, track }
        room(0).emit(RoomEvent.TrackSubscribed, track, publication, owner)
      }
      publish('video', 'TR_v', writer)
      publish('video', 'TR_share', other)
      publish('audio', 'TR_mic', other)

      expect([...sdk.screenShareTrackSidMap.value]).toEqual([])
    }
  )

  it.each([
    ['its camera as the audio', 'TR_share', 'TR_camera', []],
    ['its microphone as the video', 'TR_mic', 'TR_shareAudio', []],
    ['the same track as both', 'TR_shareAudio', 'TR_shareAudio', []],
    [
      'its camera as the audio of a share not received yet',
      'TR_later',
      'TR_camera',
      []
    ],
    [
      'the audio of a share whose video is not received yet',
      'TR_later',
      'TR_shareAudio',
      [['TR_later', 'TR_shareAudio']]
    ],
    [
      'the video of a share whose audio is not received yet',
      'TR_share',
      'TR_later',
      [['TR_share', 'TR_later']]
    ]
  ])(
    'pairs only a video with an audio when a participant wrote %s',
    async (_, videoSid, audioSid, expected) => {
      await join('a')
      const writer = {
        identity: 'writer_device',
        attributes: { [videoSid]: audioSid }
      }
      room(0).remoteParticipants.set(writer.identity, writer)
      room(0).emit(RoomEvent.ParticipantConnected, writer)
      for (const [kind, trackSid] of [
        ['video', 'TR_share'],
        ['video', 'TR_camera'],
        ['audio', 'TR_mic'],
        ['audio', 'TR_shareAudio']
      ]) {
        const track = { kind }
        const publication = { kind, trackSid, track }
        room(0).emit(RoomEvent.TrackSubscribed, track, publication, writer)
      }

      expect([...sdk.screenShareTrackSidMap.value]).toEqual(expected)
    }
  )

  it('leaves the attributes that are not of a screen share alone', async () => {
    await join('a')
    const { localParticipant } = room(0)
    localParticipant.attributes = { mode: 'test', TR_old: 'TR_oldAudio' }
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    localParticipant.trackPublications.delete(video.sid ?? '')
    video.sid = 'TR_republished'
    localParticipant.trackPublications.set(video.sid, {
      trackSid: video.sid,
      track: video,
      kind: 'video',
      source: video.source
    })

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        mode: 'test',
        [video.sid ?? '']: audio.sid
      })
    )
  })

  it('resends the screen share attribute that failed when the connection comes back', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    localParticipant.setAttributes.mockRejectedValueOnce(new Error('timeout'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await room(0).republishAllTracks()
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    warn.mockRestore()
    expect(localParticipant.attributes).toEqual({})

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    )
  })

  it('clears the resent screen share attribute when the share stops meanwhile', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const attribute = defer()
    room(0).setAttributesGate = attribute.promise

    await room(0).republishAllTracks()
    await sdk.stopScreenShare()
    attribute.resolve()

    await vi.waitFor(() => expect(localParticipant.attributes).toEqual({}))
    await new Promise(r => setTimeout(r, 0))
    expect(localParticipant.attributes).toEqual({})
    expect(sdk.screenShareTrackSidMap.value.size).toBe(0)
  })

  it('stops both screen share tracks even if withdrawing the video fails', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const failure = defer()
    // LiveKitと同じく、公開一覧から外したあとのネゴシエーションで失敗する
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      if (track === video) {
        await failure.promise
        throw new Error('negotiation failed')
      }
    })

    const stopping = sdk.stopScreenShare()
    // 公開の取り下げを待たずに、手元では両方止まる
    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    failure.resolve()
    await stopping

    expect(localParticipant.trackPublications.has(audio.sid ?? '')).toBe(false)
    expect(localParticipant.attributes[videoSid]).toBeUndefined()
    expect(toast.addErrorToast).not.toHaveBeenCalled()
    expect(sdk.isScreenSharing.value).toBe(false)
  })

  it('does not report a share that has stopped when only its pairing remains', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    await sdk.addScreenShareTrack()
    room(0).localParticipant.setAttributes.mockRejectedValueOnce(
      new Error('Request to update local metadata timed out')
    )

    await sdk.stopScreenShare()

    expect([video.stopped, audio.stopped]).toEqual([true, true])
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('goes on sharing what a reconnect published again while the pairing was being sent', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    const { localParticipant } = room(0)
    const timeout = defer()
    localParticipant.setAttributes.mockImplementationOnce(async () => {
      await timeout.promise
      throw new Error('Request to update local metadata timed out')
    })
    const starting = sdk.addScreenShareTrack()
    await vi.waitFor(() =>
      expect(localParticipant.setAttributes).toHaveBeenCalled()
    )

    await room(0).republishAllTracks()
    room(0).emit(RoomEvent.Reconnected)
    await settle()
    timeout.resolve()

    await expect(starting).resolves.toBe(true)
    expect([video.stopped, audio.stopped]).toEqual([false, false])
    expect(sdk.isScreenSharing.value).toBe(true)
    expect(localParticipant.attributes).toEqual({
      [video.sid ?? '']: audio.sid
    })
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('tells the user when the pairing cannot be sent again after a reconnect', async () => {
    await join('a')
    shareTracks()
    await sdk.addScreenShareTrack()
    room(0).localParticipant.setAttributes.mockRejectedValue(
      new Error('Request to update local metadata timed out')
    )

    await room(0).republishAllTracks()
    await settle()

    // つながり直したときにも送り直す
    room(0).emit(RoomEvent.Reconnected)
    await settle()

    expect(sdk.isScreenSharing.value).toBe(true)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['共有の音声が相手に届いていないかもしれません。共有し直してください']
    ])
  })

  describe('while the pairing is being sent again after a reconnect', () => {
    const lostPairing = '共有の音声が相手に届いていないかもしれません'
    const reconnect = async () => {
      await room(0).republishAllTracks()
      room(0).emit(RoomEvent.Reconnected)
      await settle()
    }
    const setUp = async () => {
      await join('a')
      const [video, audio] = shareTracks()
      await sdk.addScreenShareTrack()
      const { setAttributes } = room(0).localParticipant
      setAttributes.mockClear()
      const set = setAttributes.getMockImplementation()
      const timeout = defer()
      setAttributes.mockImplementation(async () => {
        await timeout.promise
        throw new Error('timed out')
      })
      await reconnect()
      expect(setAttributes.mock.calls.length).toBeGreaterThan(1)
      const fail = async () => {
        timeout.resolve()
        await settle()
      }
      const recover = () => {
        if (set) setAttributes.mockImplementation(set)
      }
      return { video, audio, fail, recover }
    }

    it('tells once when every try failed', async () => {
      const { fail } = await setUp()
      await fail()
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining(lostPairing)
      )
    })

    it('tells again when it fails after it had recovered', async () => {
      const { fail, recover } = await setUp()
      await fail()
      recover()
      await room(0).republishAllTracks()
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      room(0).localParticipant.setAttributes.mockRejectedValue(
        new Error('timed out')
      )
      await reconnect()
      expect(toast.addErrorToast).toHaveBeenCalledTimes(2)
    })

    it('tells again when it fails after the pairing had arrived late', async () => {
      const { video, audio, fail } = await setUp()
      await fail()
      const { localParticipant } = room(0)
      localParticipant.attributes = { [video.sid ?? '']: audio.sid ?? '' }
      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      await reconnect()
      expect(toast.addErrorToast).toHaveBeenCalledTimes(2)
    })

    it('does not tell about a pairing that a later reconnect replaced', async () => {
      const { video, audio, fail, recover } = await setUp()
      recover()
      await reconnect()
      await fail()
      expect(room(0).localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('does not tell when only the audio of the share has ended', async () => {
      const { audio, fail } = await setUp()
      await room(0).localParticipant.unpublishTrack(audio)
      await fail()
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('withdraws the screen share audio when only its video could not be published again', async () => {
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
    expect(sdk.isScreenSharing.value).toBe(true)

    await sdk.stopScreenShare()

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
    expect(
      Array.from(localParticipant.trackPublications.values()).map(
        p => (p as { source: string }).source
      )
    ).toEqual([Track.Source.Microphone])
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when sending the pairing of a new share times out', () => {
    /** 対応を送っているところまで進める。届いてから時間切れになることもある */
    const startSharing = async (isDelivered: boolean) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      await join('a')
      const [video, audio] = shareTracks()
      const { localParticipant } = room(0)
      const send = localParticipant.setAttributes.getMockImplementation()
      const waiting = defer()
      localParticipant.setAttributes.mockImplementationOnce(
        async attributes => {
          await waiting.promise
          if (isDelivered) await send?.(attributes)
          throw new Error('Request to update local metadata timed out')
        }
      )
      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(localParticipant.setAttributes).toHaveBeenCalledOnce()
      const timeOut = async () => {
        waiting.resolve()
        await settle()
      }
      return { video, audio, localParticipant, timeOut }
    }

    it.each([[true], [false]])(
      'goes on sharing the video when only its audio had ended (delivered: %s)',
      async isDelivered => {
        const { video, audio, localParticipant, timeOut } =
          await startSharing(isDelivered)
        audio.end()
        await localParticipant.unpublishTrack(audio)

        await timeOut()

        expect(video.stopped).toBe(false)
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('goes on sharing and tells that the sound may be missing', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(false)

      await timeOut()

      expect([video.stopped, audio.stopped]).toEqual([false, false])
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['共有の音声が相手に届いていないかもしれません。共有し直してください']
      ])

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    })

    it('says nothing while reconnecting, and sends it again after that', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(false)
      room(0).state = ConnectionState.SignalReconnecting
      await timeOut()
      expect(toast.addErrorToast).not.toHaveBeenCalled()

      localParticipant.setAttributes.mockRejectedValueOnce(
        new Error('Request to update local metadata timed out')
      )
      room(0).state = ConnectionState.Connected
      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(toast.addErrorToast).toHaveBeenCalledOnce()

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
    })

    it('says nothing when the pairing had been delivered', async () => {
      const { video, audio, localParticipant, timeOut } =
        await startSharing(true)

      await timeOut()

      expect(localParticipant.attributes).toEqual({
        [video.sid ?? '']: audio.sid
      })
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('clears what was delivered after the share stopped', async () => {
      const { localParticipant, timeOut } = await startSharing(true)
      await sdk.stopScreenShare()

      await timeOut()

      expect(localParticipant.attributes).toEqual({})
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('tells that the share failed when LiveKit stopped the audio it could not publish', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await join('a')
    const [video, audio] = shareTracks()
    const { publishTrack } = room(0).localParticipant
    const publish = publishTrack.getMockImplementation()
    publishTrack.mockImplementation(async track => {
      if (track !== audio) return publish?.(track) as never
      track.stop()
      throw new Error('publishing rejected as engine not connected')
    })
    onTestFinished(() => {
      if (publish) publishTrack.mockImplementation(publish)
    })

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)

    expect(video.stopped).toBe(true)
    expect(sdk.isScreenSharing.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'スクリーン共有に失敗しました'
    )
  })

  it('clears the pairing only after the share is withdrawn', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    const negotiation = defer()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      await negotiation.promise
    })

    const stopping = sdk.stopScreenShare()
    await new Promise(r => setTimeout(r, 0))
    // 取り下げが相手に届くまでは、音声が共有のものだと分かるよう残す
    expect(localParticipant.attributes[videoSid]).toBe(audio.sid)
    negotiation.resolve()
    await stopping

    expect(localParticipant.attributes[videoSid]).toBeUndefined()
  })

  it('clears the pairing even if the withdrawal does not return', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const videoSid = video.sid ?? ''
    const unpublish = localParticipant.unpublishTrack.getMockImplementation()
    localParticipant.unpublishTrack.mockImplementation(async (track, stop) => {
      await unpublish?.(track, stop)
      await new Promise(() => undefined)
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      void sdk.stopScreenShare()
      await vi.advanceTimersByTimeAsync(3000)
      expect(localParticipant.attributes[videoSid]).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not report a stop the leave cut short', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    const failure = defer()
    // 切断で送れなくなった属性の更新は、LiveKitでは時間切れで失敗する
    localParticipant.setAttributes.mockImplementation(async () => {
      await failure.promise
      throw new Error('Request to update local metadata timed out')
    })

    const stopping = sdk.stopScreenShare()
    await sdk.leaveRoom({ silent: true })
    failure.resolve()
    await stopping

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when LiveKit could not republish the screen share', () => {
    const video = () => new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = () =>
      new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)

    /** 共有を始め、再接続で公開し直せずに外れたところまで進める */
    const loseShare = async () => {
      await join('a')
      const tracks = [video(), audio()] as const
      vi.mocked(createLocalScreenTracks).mockResolvedValue(tracks as never)
      await sdk.addScreenShareTrack()
      const { localParticipant } = room(0)
      for (const track of tracks) {
        await localParticipant.unpublishTrack(track, false)
      }
      localParticipant.attributes = {}
      return { localParticipant, tracks }
    }

    it('publishes it again and pairs its sound', async () => {
      const { localParticipant, tracks } = await loseShare()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      const [picture, sound] = tracks
      const published = Array.from(
        localParticipant.trackPublications.values(),
        p => (p as { track: unknown }).track
      )
      expect(published).toEqual(expect.arrayContaining([...tracks]))
      expect(localParticipant.attributes).toEqual({
        [picture.sid ?? '']: sound.sid
      })
      expect(sdk.isScreenSharing.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('ends it silently when the user stopped it before the reconnect', async () => {
      const { localParticipant, tracks } = await loseShare()
      const [picture, sound] = tracks
      localParticipant.publishTrack.mockClear()

      picture.end()
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(sound.stopped).toBe(true)

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      expect(localParticipant.publishTrack).not.toHaveBeenCalled()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('stops it without publishing it when LiveKit had stopped its video', async () => {
      const { localParticipant, tracks } = await loseShare()
      const [picture, sound] = tracks
      picture.stop()
      localParticipant.publishTrack.mockClear()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(localParticipant.publishTrack).not.toHaveBeenCalled()
      expect(sound.stopped).toBe(true)
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })

    it('stops it when LiveKit had stopped its sound', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { tracks } = await loseShare()
      const [picture, sound] = tracks
      sound.stop()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(picture.stopped).toBe(true)
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })

    it('stops it and tells the user when it fails again', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { tracks } = await loseShare()
      failToPublish()

      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(tracks.map(t => t.stopped)).toEqual([true, true])
      expect(sdk.isScreenSharing.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        '再接続で映像を共有できなかったため、共有を止めました'
      )
    })
  })

  it('does not share a screen whose video had ended before the share began', async () => {
    await join('a')
    const [video, audio] = shareTracks()
    video.stop()
    const { publishTrack } = room(0).localParticipant
    publishTrack.mockClear()

    await expect(sdk.addScreenShareTrack()).resolves.toBe(false)
    expect(publishTrack).not.toHaveBeenCalled()
    expect(audio.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when only the audio of a screen share ends', () => {
    const prepareShare = () => {
      const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
      const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
      vi.mocked(createLocalScreenTracks).mockResolvedValue([
        video,
        audio
      ] as never)
      return { video, audio }
    }
    /** 終わったトラックは公開できない */
    const rejectEnded = () => {
      const { publishTrack } = room(0).localParticipant
      const publish = publishTrack.getMockImplementation()
      publishTrack.mockImplementation(async track => {
        if (!publish || track.stopped) throw new Error('the track has ended')
        return publish(track)
      })
    }
    const publishedKinds = () =>
      Array.from(
        room(0).localParticipant.trackPublications.values(),
        p => (p as { source: string }).source
      ).filter(source => source.startsWith('screen_share'))

    it.each([
      ['while it is published', true],
      ['while it is not published', false]
    ])(
      'republishes the video after a reconnect when it ended %s',
      async (_, isPublishedThen) => {
        await join('a')
        const { video, audio } = prepareShare()
        await sdk.addScreenShareTrack()
        rejectEnded()
        const { localParticipant } = room(0)

        if (isPublishedThen) await localParticipant.unpublishTrack(audio)
        await localParticipant.unpublishTrack(video, false)
        await localParticipant.unpublishTrack(audio, false)
        audio.end()
        localParticipant.publishTrack.mockClear()
        room(0).emit(RoomEvent.Reconnected)
        await settle()

        expect(localParticipant.publishTrack).toHaveBeenCalledOnce()
        expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
        expect(video.stopped).toBe(false)
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(toast.addErrorToast).not.toHaveBeenCalled()

        await sdk.stopScreenShare()
        expect(video.stopped).toBe(true)
        expect(sdk.isScreenSharing.value).toBe(false)
      }
    )

    it.each([
      ['before', 'video'],
      ['just after', 'audio']
    ])(
      'goes on sharing the video when it ends %s it is published',
      async (_, kind) => {
        await join('a')
        const { audio } = prepareShare()
        const { publishTrack } = room(0).localParticipant
        const publish = publishTrack.getMockImplementation()
        publishTrack.mockImplementation(async track => {
          const publication = await publish?.(track)
          if (track.kind === kind) {
            audio.end()
            await room(0).localParticipant.unpublishTrack(audio)
          }
          return publication as never
        })

        await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
        expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
        expect(sdk.isScreenSharing.value).toBe(true)
        expect(room(0).localParticipant.attributes).toEqual({})
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      }
    )

    it('shares the video when it had ended before the share began', async () => {
      await join('a')
      const { audio } = prepareShare()
      audio.stop()

      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('goes on sharing the video when it ends while it is being published', async () => {
      await join('a')
      const { video, audio } = prepareShare()
      const { publishTrack } = room(0).localParticipant
      const publish = publishTrack.getMockImplementation()
      publishTrack.mockImplementation(async track => {
        if (track !== audio) return publish?.(track) as never
        audio.end()
        throw new Error('the track has ended')
      })

      await expect(sdk.addScreenShareTrack()).resolves.toBe(true)
      expect(publishedKinds()).toEqual([Track.Source.ScreenShare])
      expect(video.stopped).toBe(false)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('stops a screen share LiveKit could not republish when leaving', async () => {
    await join('a')
    const video = new fake.FakeTrack('video', Track.Source.ScreenShare)
    const audio = new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
    vi.mocked(createLocalScreenTracks).mockResolvedValue([
      video,
      audio
    ] as never)
    await sdk.addScreenShareTrack()
    const { localParticipant } = room(0)
    await localParticipant.unpublishTrack(video, false)
    await localParticipant.unpublishTrack(audio, false)

    await sdk.leaveRoom({ silent: true })

    expect(video.stopped).toBe(true)
    expect(audio.stopped).toBe(true)
  })
})
