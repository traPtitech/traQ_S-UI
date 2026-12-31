import { RoomEvent } from 'livekit-client'

const {
  addInfoToast,
  applySinkId,
  at,
  defer,
  fake,
  getUserMedia,
  join,
  joinGranted,
  joinedChannel,
  microphone,
  microphoneContexts,
  requestOptions,
  room,
  rtcSettings,
  sdk,
  setCanPublish,
  setUpCallTests,
  settle,
  toast
} = await vi.hoisted(() => import('./callSetup'))

/** 決めるまで、どの音の出力先も決まらないようにする */
const holdSinks = () => {
  const decided = defer<'applied'>()
  vi.mocked(applySinkId).mockImplementation(() => decided.promise)
  onTestFinished(() => {
    vi.mocked(applySinkId).mockImplementation(async () => 'applied')
  })
  return () => decided.resolve('applied')
}

describe('the call', () => {
  setUpCallTests()

  it('gives up joining when the server does not answer', async () => {
    requestOptions.length = 0

    await join('a')

    expect(requestOptions).toEqual([{ timeout: 10000 }, { timeout: 10000 }])
  })

  it('disconnects a room that finished connecting after the leave', async () => {
    const connecting = defer()
    const joining = sdk.joinRoom('channel')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    room(0).connecting = connecting.promise
    const connect = vi.spyOn(room(0), 'connect')
    await vi.waitFor(() => expect(connect).toHaveBeenCalled())

    await sdk.leaveRoom()
    expect(fake.log).toEqual(['room1.disconnect'])
    connecting.resolve()

    await joining
    expect(joinedChannel()).toBeUndefined()
    // 退出での切断は接続の前なので、接続し終えたあとにもう一度切る
    expect(fake.log).toEqual([
      'room1.disconnect',
      'room1.connected',
      'room1.disconnect'
    ])
  })

  it('leaves even if the disconnect fails', async () => {
    await join('a')
    fake.faults.target = { op: 'disconnect', index: 1, mode: 'reject' }

    await expect(sdk.leaveRoom()).resolves.toBeUndefined()

    expect(fake.faults.fired).toBe(true)
    expect(at(fake.FakeMixer.instances, 0).played).toContain('qall_end')
  })

  it('does not let an old leave touch the next call', async () => {
    await join('a')
    expect(joinedChannel()).toBe('a')
    const mixerA = at(fake.FakeMixer.instances, 0)
    const endSound = defer()
    mixerA.endSound = endSound.promise

    const leaving = sdk.leaveRoom()
    await join('b')
    expect(joinedChannel()).toBe('b')
    const roomB = room(1)
    const mixerB = at(fake.FakeMixer.instances, 1)
    const tracksOfB = new Map(sdk.tracksMap.value)
    expect(tracksOfB.size).toBeGreaterThan(0)

    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    endSound.resolve()
    await leaving

    expect(fake.log).not.toContain(`${roomB.name}.disconnect`)
    expect(sdk.tracksMap.value).toEqual(tracksOfB)
    expect(mixerB.played).not.toContain('qall_joined')
    const contextsOfB = fake.FakeAudioContext.instances.slice(-3)
    expect(contextsOfB.every(c => !c.closed)).toBe(true)
  })

  it('stays in the next call when the last room tells it was disconnected late', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    onTestFinished(() => sdk.qallMitt.off('disconnected', disconnected))
    await join('a')
    await sdk.leaveRoom()
    await join('b')

    room(0).emit(RoomEvent.Disconnected)

    expect(joinedChannel()).toBe('b')
    expect(disconnected).not.toHaveBeenCalled()
  })

  describe('the speakers', () => {
    const arrive = (index: number) => {
      const speaker = { identity: 'other_device', attributes: {} }
      room(index).remoteParticipants.set(speaker.identity, speaker)
      return speaker
    }
    const speak = (index: number, ...speakers: object[]) => {
      room(index).emit(RoomEvent.ActiveSpeakersChanged, speakers)
      return sdk.speakerIdentities.value
    }

    it('are the people in the call who are speaking', async () => {
      await join('a')
      const other = arrive(0)
      const { localParticipant } = room(0)
      expect(speak(0, localParticipant, other)).toEqual([
        localParticipant,
        other
      ])
      expect(speak(0, other)).toEqual([other])
      expect(speak(0)).toEqual([])
    })

    it('are not carried over to the next call', async () => {
      await join('a')
      const other = arrive(0)
      expect(speak(0, other)).toHaveLength(1)

      await sdk.leaveRoom()
      await join('b')

      expect(speak(0, other)).toEqual([])
    })

    it('are not kept through a full reconnect', async () => {
      await join('a')
      const before = arrive(0)
      speak(0, before)

      room(0).remoteParticipants.clear()
      room(0).emit(RoomEvent.ParticipantDisconnected, before)
      const after = arrive(0)
      room(0).emit(RoomEvent.ParticipantConnected, after)
      room(0).emit(RoomEvent.Reconnected)
      expect(sdk.speakerIdentities.value).toEqual([])

      // LiveKitは、再接続の前に話していた人も一覧に残し続ける
      expect(speak(0, before, room(0).localParticipant)).toEqual([
        room(0).localParticipant
      ])
      expect(speak(0, after)).toEqual([after])
    })
  })

  it('joins even if the sound effects cannot be loaded', async () => {
    fake.FakeMixer.failsToLoad = true
    try {
      await join('a')
      expect(joinedChannel()).toBe('a')
    } finally {
      fake.FakeMixer.failsToLoad = false
    }
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('applies the master volume to the sounds', async () => {
    await join('a')
    onTestFinished(() => {
      rtcSettings.masterVolume.value = 1
    })

    rtcSettings.masterVolume.value = 0.3
    await settle()

    expect(
      at(fake.FakeMixer.instances, 0).setMasterVolume
    ).toHaveBeenCalledExactlyOnceWith(0.3)
  })

  it('stays in the call while the page is only asked to leave', async () => {
    await join('a')

    // ファイルのダウンロードや、離れる確認のキャンセルでは、ページに残る
    expect(room(0).options).toMatchObject({ disconnectOnPageLeave: false })
    window.dispatchEvent(new Event('beforeunload'))
    await settle()
    expect(room(0).isConnected).toBe(true)
    expect(sdk.isMicOn.value).toBe(true)

    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    window.dispatchEvent(new Event('pagehide'))
    await settle()
    expect(room(0).isConnected).toBe(false)
    expect(sdk.isMicOn.value).toBe(false)
    expect(disconnected).toHaveBeenCalledOnce()
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('leaves the call when the server disconnects it', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    await join('a')
    const microphoneTracks = fake.FakeTrack.instances.filter(
      t => t.kind === 'audio'
    )

    room(0).emit(RoomEvent.Disconnected)

    expect(disconnected).toHaveBeenCalledOnce()
    await vi.waitFor(() =>
      expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    )
    expect(microphoneTracks.every(t => t.stopped)).toBe(true)
    expect(sdk.isMicOn.value).toBe(false)
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('closes everything when the join fails', async () => {
    fake.faults.target = { op: 'connect', index: 1, mode: 'reject' }
    await expect(sdk.joinRoom('a')).rejects.toThrow('injected')

    expect(fake.FakeAudioContext.instances.length).toBeGreaterThan(0)
    expect(fake.FakeAudioContext.instances.every(c => c.closed)).toBe(true)
    await expect(sdk.addCameraTrack()).resolves.toBe(false)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('plays the voices at the master volume', async () => {
    onTestFinished(() => {
      rtcSettings.masterVolume.value = 1
    })
    rtcSettings.masterVolume.value = 0.25
    await settle()
    await join('a')
    const { gains } = at(fake.FakeAudioContext.instances, 0)
    expect(gains).toEqual([expect.objectContaining({ value: 0.5 })])

    rtcSettings.masterVolume.value = 0.5
    await settle()
    expect(gains).toEqual([expect.objectContaining({ value: 1 })])
  })

  it('fails a join that was disconnected before it finished', async () => {
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    vi.spyOn(room(0), 'connect').mockImplementationOnce(async () => {
      room(0).state = 'disconnected'
      room(0).emit(RoomEvent.Disconnected)
    })

    await expect(joining).rejects.toThrow('Disconnected while joining')
    // 参加の失敗として知らせるので、切断としては知らせない
    expect(disconnected).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('can mute and leave while the sounds are not ready', async () => {
    const decideSinks = holdSinks()
    await join('a')
    expect(joinedChannel()).toBe('a')
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.FakeMixer.instances).toHaveLength(0)

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(false)
    await sdk.leaveRoom()
    expect(fake.log).toContain('room1.disconnect')

    decideSinks()
    await settle()
    expect(fake.FakeMixer.instances).toHaveLength(0)
  })

  it('plays the sounds while the microphone permission is not answered', async () => {
    getUserMedia.mockImplementation(() => new Promise(() => undefined))
    await join('a')
    expect(sdk.isMicStarting.value).toBe(true)
    const mixer = at(fake.FakeMixer.instances, 0)
    expect(mixer.played).toEqual(['qall_start'])

    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    expect(mixer.played).toEqual(['qall_start', 'qall_joined'])

    // 取り消してまたオンにしても、効果音を用意し直さない
    await sdk.toggleMicTrack()
    void sdk.toggleMicTrack()
    await settle()
    expect(fake.FakeMixer.instances).toHaveLength(1)

    await sdk.leaveRoom()
    expect(mixer.played).toEqual(['qall_start', 'qall_joined', 'qall_end'])
  })

  describe('when the browser holds the sounds back', () => {
    /** 操作の直後かマイクを使っている間しか、contextを動かせないようにする */
    const holdSounds = () => {
      let isAllowed = false
      const waiting: [unknown, () => void][] = []
      fake.FakeAudioContext.onResume = async context => {
        if (!isAllowed) {
          return new Promise(resolve => waiting.push([context, resolve]))
        }
        waiting.forEach(([c, resolve]) => c === context && resolve())
      }
      return () => {
        isAllowed = true
      }
    }

    const { initialState, onResume } = fake.FakeAudioContext
    beforeEach(() => {
      fake.FakeAudioContext.initialState = 'suspended'
    })
    afterEach(() => {
      Object.assign(fake.FakeAudioContext, { initialState, onResume })
    })

    it('plays the start sound once the microphone is ready', async () => {
      const allow = holdSounds()
      const answer = defer()
      getUserMedia.mockImplementation(async () => {
        await answer.promise
        allow()
        return microphone()
      })
      await join('a')
      const mixer = at(fake.FakeMixer.instances, 0)
      expect(mixer.played).toEqual([])

      answer.resolve()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(true))
      await settle()
      expect(mixer.played).toEqual(['qall_start'])
    })

    it('lets a click play them while the permission is not answered', async () => {
      const allow = holdSounds()
      getUserMedia.mockImplementation(() => new Promise(() => undefined))
      await join('a')
      const mixer = at(fake.FakeMixer.instances, 0)
      expect(mixer.played).toEqual([])

      allow()
      document.dispatchEvent(new Event('pointerup'))
      await settle()
      expect(mixer.played).toEqual(['qall_start'])
    })

    it('does not wake them up after leaving', async () => {
      holdSounds()
      await join('a')
      await sdk.leaveRoom()
      const context = at(fake.FakeMixer.instances, 0).context as InstanceType<
        typeof fake.FakeAudioContext
      >
      const { resume } = context
      const before = vi.mocked(resume).mock.calls.length
      document.dispatchEvent(new Event('pointerup'))
      expect(resume).toHaveBeenCalledTimes(before)
    })
  })

  it('does not report the speaker of a call that has ended', async () => {
    await join('a')
    const mixerContextA = at(fake.FakeMixer.instances, 0).context
    const result = defer<'applied' | 'failed'>()
    vi.mocked(applySinkId).mockImplementation(async context =>
      context === mixerContextA ? result.promise : 'applied'
    )
    rtcSettings.audioOutputDeviceId.value = 'missing'
    await Promise.resolve()

    await sdk.leaveRoom()
    await join('b')
    result.resolve('failed')
    await settle()

    expect(addInfoToast).not.toHaveBeenCalled()
    rtcSettings.audioOutputDeviceId.value = ''
  })

  it('plays no sound before the output device is decided', async () => {
    const decideSinks = holdSinks()
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(applySinkId).toHaveBeenCalled())
    room(0).emit(RoomEvent.ParticipantConnected, { identity: 'other_device' })
    await new Promise(r => setTimeout(r, 0))
    expect(fake.FakeMixer.instances.flatMap(m => m.played)).toEqual([])

    decideSinks()
    await joining
    expect(joinedChannel()).toBe('a')
    await vi.waitFor(() =>
      expect(fake.FakeMixer.instances.flatMap(m => m.played)).toEqual([
        'qall_start'
      ])
    )
  })

  describe('with a speaker that needs the microphone permission', () => {
    const sinks = new Map<unknown, string>()
    let isAllowed = false
    /** 受信した音声を鳴らした出力先 */
    const voiceSinks: (string | undefined)[] = []
    const { onOutput } = fake.FakeAudioContext
    const effectSinks = () =>
      fake.FakeMixer.instances.map(m => sinks.get(m.context))
    const playVoice = () =>
      sdk.receivedAudio.value?.play(
        {} as never,
        document.createElement('audio'),
        1
      )

    beforeEach(() => {
      vi.stubGlobal('MediaStream', class {})
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
      sinks.clear()
      voiceSinks.length = 0
      fake.FakeAudioContext.onOutput = context => {
        voiceSinks.push(sinks.get(context))
      }
      isAllowed = false
      rtcSettings.audioOutputDeviceId.value = 'headset'
      vi.mocked(applySinkId).mockImplementation(async (context, deviceId) => {
        if (deviceId !== '' && !isAllowed) return 'failed'
        sinks.set(context, deviceId)
        Object.assign(context, { sinkId: deviceId })
        return 'applied'
      })
    })
    afterEach(() => {
      fake.FakeAudioContext.onOutput = onOutput
      rtcSettings.audioOutputDeviceId.value = ''
      vi.mocked(applySinkId).mockImplementation(async () => 'applied')
    })

    it('plays the voices and the sounds on it once the microphone is allowed', async () => {
      const prompt = defer<ReturnType<typeof microphone>>()
      getUserMedia.mockImplementationOnce(async () => prompt.promise)
      await join('a')
      playVoice()
      expect(voiceSinks).toEqual([])

      isAllowed = true
      prompt.resolve(microphone())
      await settle()

      expect(voiceSinks).toEqual(['headset'])
      expect(effectSinks()).toEqual(['headset'])
      expect(addInfoToast).not.toHaveBeenCalled()
    })

    it.each([
      [
        'denied',
        () =>
          getUserMedia.mockRejectedValueOnce(
            new DOMException('denied', 'NotAllowedError')
          )
      ],
      [
        'not needed',
        () => {
          room(0).localParticipant.permissions.canPublish = false
        }
      ]
    ])(
      'plays them on the default speaker when the microphone is %s',
      async (_, prepare) => {
        const joining = sdk.joinRoom('a')
        prepare()
        await joining
        playVoice()
        await settle()

        expect(voiceSinks).toEqual([''])
        expect(effectSinks()).toEqual([''])
        expect(addInfoToast).toHaveBeenCalledOnce()
      }
    )

    it('does not keep the voices waiting when the permission is granted while joining', async () => {
      await joinGranted()
      playVoice()
      await settle()

      expect(voiceSinks).toEqual([''])
      expect(effectSinks()).toEqual([''])
    })

    it('moves the voices to it when a listener is allowed to speak', async () => {
      const joining = sdk.joinRoom('a')
      room(0).localParticipant.permissions = { canPublish: false }
      await joining
      playVoice()
      await settle()
      expect(voiceSinks).toEqual([''])

      setCanPublish(0, true)
      isAllowed = true
      await sdk.toggleMicTrack()
      await settle()
      expect([...sinks.values()]).toEqual(['headset', 'headset'])
    })

    it('moves the voices and the sounds to the speaker chosen during the call', async () => {
      isAllowed = true
      await join('a')
      expect([...sinks.values()]).toEqual(['headset', 'headset'])

      rtcSettings.audioOutputDeviceId.value = 'monitor'
      await settle()
      expect([...sinks.values()]).toEqual(['monitor', 'monitor'])
    })

    it('starts nothing on the previous speaker while another one is being applied', async () => {
      isAllowed = true
      await join('a')
      await settle()
      playVoice()
      const { played } = at(fake.FakeMixer.instances, 0)
      const enter = (identity: string) =>
        room(0).emit(RoomEvent.ParticipantConnected, { identity })
      expect([voiceSinks, played]).toEqual([['headset'], ['qall_start']])

      const applySink = vi.mocked(applySinkId).getMockImplementation()
      if (!applySink) throw new Error('applySinkId is not implemented')
      const applying = defer()
      vi.mocked(applySinkId).mockImplementation(async (...args) => {
        await applying.promise
        return applySink(...args)
      })
      rtcSettings.audioOutputDeviceId.value = 'monitor'
      playVoice()
      enter('b_device')
      await settle()
      playVoice()
      enter('c_device')
      await settle()
      expect([voiceSinks, played]).toEqual([['headset'], ['qall_start']])

      applying.resolve()
      await settle()
      enter('d_device')
      expect(voiceSinks).toEqual(['headset', 'monitor', 'monitor'])
      expect(played).toEqual(['qall_start', 'qall_joined'])
    })

    it('does not keep the voices waiting for a microphone that was cancelled', async () => {
      getUserMedia.mockImplementationOnce(() => new Promise(() => undefined))
      await join('a')
      playVoice()
      expect(voiceSinks).toEqual([])

      await sdk.toggleMicTrack()
      await settle()
      expect(voiceSinks).toEqual([''])
      expect(effectSinks()).toEqual([''])

      isAllowed = true
      await sdk.toggleMicTrack()
      await settle()
      expect([...sinks.values()]).toEqual(['headset', 'headset'])
    })
  })

  it('does not show a track that was gone before the connection came back', async () => {
    await join('a')
    const other = { identity: 'other_device', attributes: {} }
    const track = { kind: 'video' }
    // LiveKitは、つながるまで溜めた知らせを、外れた知らせより後に出す
    const publication = { kind: 'video', trackSid: 'TR_v', track: undefined }
    room(0).emit(RoomEvent.TrackUnsubscribed, track, publication, other)
    room(0).emit(RoomEvent.TrackSubscribed, track, publication, other)

    expect(sdk.tracksMap.value.has('TR_v')).toBe(false)
  })

  describe('the data other participants send', () => {
    const receive = (text: string) => {
      const received = vi.fn()
      sdk.qallMitt.on('pushStamp', received)
      onTestFinished(() => sdk.qallMitt.off('pushStamp', received))
      room(0).emit(RoomEvent.DataReceived, new TextEncoder().encode(text))
      return received.mock.calls.flat()
    }

    it('shows a stamp', async () => {
      await join('a')
      expect(receive('{"type":"stamp","message":"stamp-id"}')).toEqual([
        'stamp-id'
      ])
    })

    it.each([
      [''],
      ['hello'],
      ['null'],
      ['1'],
      ['{"type":"stamp"}'],
      ['{"type":"stamp","message":""}'],
      ['{"type":"stamp","message":1}'],
      ['{"type":"stamp","message":{"id":"stamp-id"}}'],
      ['{"type":"other","message":"stamp-id"}']
    ])('ignores %j', async text => {
      await join('a')
      expect(receive(text)).toEqual([])
    })
  })

  it('plays the sounds of joining and leaving only for others, not for my own reconnect', async () => {
    const other = { identity: 'other_device', attributes: {} }
    await join('a')
    const { played } = at(fake.FakeMixer.instances, 0)
    const connect = () => {
      room(0).remoteParticipants.set(other.identity, other)
      room(0).emit(RoomEvent.ParticipantConnected, other)
    }
    const disconnect = () => {
      room(0).remoteParticipants.delete(other.identity)
      room(0).emit(RoomEvent.ParticipantDisconnected, other)
    }
    played.length = 0

    connect()
    await settle()
    expect(played).toEqual(['qall_joined'])

    // 完全な再接続では、全員の退出が届いてから再接続中になる
    disconnect()
    room(0).state = 'reconnecting'
    await settle()
    // つながり直すと、一覧を取り直した後に全員の参加が届く
    room(0).state = 'connected'
    room(0).remoteParticipants.set(other.identity, other)
    room(0).emit(RoomEvent.Reconnected)
    connect()
    await settle()
    expect(played).toEqual(['qall_joined'])

    disconnect()
    await settle()
    expect(played).toEqual(['qall_joined', 'qall_left'])
  })

  it('lists everyone connected until they leave, with or without a track', async () => {
    const other = { identity: 'other_device', attributes: {} }
    const me = { identity: 'me_device', isLocal: true, canPublish: true }
    await join('a')
    expect(sdk.participants.value).toEqual([me])

    room(0).remoteParticipants.set(other.identity, other)
    room(0).emit(RoomEvent.ParticipantConnected, other)
    expect(sdk.participants.value).toEqual([
      me,
      { identity: 'other_device', isLocal: false, canPublish: false }
    ])

    room(0).remoteParticipants.delete(other.identity)
    room(0).emit(RoomEvent.ParticipantDisconnected, other)
    expect(sdk.participants.value).toEqual([me])
  })

  it('does not treat a sound effect as someone who joins and leaves', async () => {
    const effect = { identity: 'soundboard-1', attributes: {} }
    await join('a')
    const { played } = at(fake.FakeMixer.instances, 0)
    played.length = 0

    room(0).remoteParticipants.set(effect.identity, effect)
    room(0).emit(RoomEvent.ParticipantConnected, effect)
    expect(sdk.participants.value).toEqual([
      { identity: 'me_device', isLocal: true, canPublish: true }
    ])
    room(0).remoteParticipants.delete(effect.identity)
    room(0).emit(RoomEvent.ParticipantDisconnected, effect)
    await settle()

    expect(played).toEqual([])
  })
})
