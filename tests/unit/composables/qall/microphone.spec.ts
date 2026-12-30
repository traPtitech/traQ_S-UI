import { RoomEvent } from 'livekit-client'

import type { Deferred } from './callSetup'

const {
  addInfoToast,
  at,
  defer,
  failToPublish,
  fake,
  getUserMedia,
  join,
  joinedChannel,
  microphone,
  microphoneContexts,
  publishedTracks,
  room,
  rtcSettings,
  sdk,
  setUpCallTests,
  settle,
  toast,
  worklet
} = await vi.hoisted(() => import('./callSetup'))

describe('the microphone of a call', () => {
  setUpCallTests()

  it('switches to another microphone when the used one is unplugged', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    await join('a')
    const published = room(0).localParticipant.publishTrack.mock.calls.length

    at(first.getAudioTracks(), 0).end()

    await vi.waitFor(() =>
      expect(addInfoToast).toHaveBeenCalledWith(
        'マイクが外れたため、使えるマイクにつなぎ直しました'
      )
    )
    // 同じトラックで送り続けるので、公開し直さない
    expect(room(0).localParticipant.publishTrack).toHaveBeenCalledTimes(
      published
    )
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)

    await sdk.leaveRoom({ silent: true })
    expect(at(second.getAudioTracks(), 0).stopped).toBe(true)
  })

  describe('when the microphone settings are changed during the call', () => {
    const suppressorNode = { connect: vi.fn() }
    const gate = { connect: vi.fn() }
    const joinWithSettings = async (joining: () => Promise<unknown>) => {
      worklet.supported = true
      worklet.createRnnoiseNode.mockResolvedValue(suppressorNode)
      worklet.createNoiseGateNode.mockResolvedValue(gate)
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      rtcSettings.noiseSuppression.value = 'rnnoise'
      rtcSettings.noiseGateThreshold.value = -50
      await joining()
      rtcSettings.audioInputDeviceId.value = 'mic-b'
      rtcSettings.noiseSuppression.value = 'browser'
      rtcSettings.noiseGateThreshold.value = -10
      getUserMedia.mockClear()
      worklet.createNoiseGateNode.mockClear()
    }
    const requested = () =>
      getUserMedia.mock.calls.map(([{ audio }]) => [
        audio.deviceId,
        audio.noiseSuppression
      ])
    afterEach(() => {
      rtcSettings.audioInputDeviceId.value = ''
    })

    it('replaces an unplugged microphone with the settings of the join', async () => {
      const first = microphone()
      getUserMedia.mockResolvedValueOnce(first)
      await joinWithSettings(() => join('a'))

      at(first.getAudioTracks(), 0).end()

      await vi.waitFor(() => expect(addInfoToast).toHaveBeenCalledTimes(1))
      expect(requested()).toEqual([[{ exact: 'mic-a' }, false]])
    })

    it('prepares a cancelled microphone again with the settings of the join', async () => {
      getUserMedia.mockImplementationOnce(
        async () => new Promise(() => undefined)
      )
      await joinWithSettings(() => join('a'))
      await sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(false)

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(true)
      expect(requested()).toEqual([[{ exact: 'mic-a' }, false]])
      expect(worklet.createNoiseGateNode).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        -50
      )
    })

    it('uses the changed settings in the next call', async () => {
      await joinWithSettings(() => join('a'))
      await join('b')

      expect(requested()).toEqual([[{ exact: 'mic-b' }, true]])
      expect(worklet.createNoiseGateNode).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        -10
      )
    })
  })

  it('shows the microphone as off when no other microphone is left', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
    await join('a')

    at(first.getAudioTracks(), 0).end()

    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    expect(toast.addErrorToast).toHaveBeenCalledWith(
      'マイクが使えなくなりました。マイクを確認してください'
    )
  })

  it('reports a lost microphone even if muting fails', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
    await join('a')
    const [published] =
      room(0).localParticipant.publishTrack.mock.calls[0] ?? []
    published?.mute.mockRejectedValueOnce(new Error('failed to mute'))

    at(first.getAudioTracks(), 0).end()
    await settle()

    expect(published?.mute).toHaveBeenCalled()
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'マイクが使えなくなりました。マイクを確認してください'
    )
  })

  it('stops a microphone it could not connect', async () => {
    const acquired = microphone()
    getUserMedia.mockResolvedValueOnce(acquired)
    vi.spyOn(
      fake.FakeAudioContext.prototype,
      'createMediaStreamSource'
    ).mockImplementationOnce(() => {
      throw new DOMException('', 'InvalidStateError')
    })
    await join('a')

    expect(at(acquired.getAudioTracks(), 0).stopped).toBe(true)
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'マイクの共有に失敗しました'
    )
  })

  it('connects a microphone again when unmuting after every microphone was unplugged', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
      .mockResolvedValueOnce(second)
    await join('a')
    const published = room(0).localParticipant.publishTrack.mock.calls.length
    at(first.getAudioTracks(), 0).end()
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    // 同じトラックで送るので、公開し直さない
    expect(room(0).localParticipant.publishTrack).toHaveBeenCalledTimes(
      published
    )
  })

  it('keeps the microphone off when no microphone is found on unmuting', async () => {
    const first = microphone()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockRejectedValue(new DOMException('', 'NotFoundError'))
    await join('a')
    at(first.getAudioTracks(), 0).end()
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }

    await sdk.toggleMicTrack()

    expect(micPublication.track.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenLastCalledWith(
      'マイクが使えません。マイクを確認してください'
    )
  })

  describe('when a microphone is found again after every one was unplugged', () => {
    type Stream = ReturnType<typeof microphone>
    /** マイクをすべて外してオフになった後、ボタンを押すたびに答えを待たせる */
    const loseMicrophones = async () => {
      const first = microphone()
      const notFound = new DOMException('', 'NotFoundError')
      getUserMedia.mockResolvedValueOnce(first).mockRejectedValueOnce(notFound)
      // 選んだマイクがなければ、既定のマイクも探す
      if (rtcSettings.audioInputDeviceId.value) {
        getUserMedia.mockRejectedValueOnce(notFound)
      }
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
      vi.clearAllMocks()
      const answers: Deferred<Stream>[] = []
      getUserMedia.mockImplementation(() => {
        const answer = defer<Stream>()
        answers.push(answer)
        return answer.promise
      })
      return answers
    }

    it('unmutes only after it is published again when a reconnect came meanwhile', async () => {
      const answers = await loseMicrophones()
      const { localParticipant } = room(0)
      const [track] = publishedTracks()
      if (!track) throw new Error('The microphone is not published')
      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(1))

      // 公開し直す間にミュートを解除すると、前のSIDの解除として送られ、相手にはミュートのまま残る
      await localParticipant.unpublishTrack(track, false)
      const publish = localParticipant.publishTrack.getMockImplementation()
      const republishing = defer()
      localParticipant.publishTrack.mockImplementationOnce(async t => {
        await republishing.promise
        return publish?.(t) as never
      })
      at(answers, 0).resolve(microphone())
      await settle()
      expect(track.unmute).not.toHaveBeenCalled()

      republishing.resolve()
      await unmuting
      expect(publishedTracks()).toEqual([track])
      expect(sdk.isMicOn.value).toBe(true)
    })

    it('shows that it is being prepared, and lets the button cancel it', async () => {
      const answers = await loseMicrophones()

      const unmuting = sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(true)
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      await sdk.toggleMicTrack()
      expect(sdk.isMicStarting.value).toBe(false)
      at(answers, 0).resolve(microphone())
      await unmuting

      expect(answers).toHaveLength(1)
      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('stays muted when an earlier unmute ends after muting', async () => {
      const answers = await loseMicrophones()
      const cancelled = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      await sdk.toggleMicTrack()
      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(answers).toHaveLength(2))
      at(answers, 1).resolve(microphone())
      await unmuting
      expect(sdk.isMicOn.value).toBe(true)
      await sdk.toggleMicTrack()
      expect(sdk.isMicOn.value).toBe(false)

      at(answers, 0).resolve(microphone())
      await cancelled

      expect(sdk.isMicOn.value).toBe(false)
      expect(sdk.isMicStarting.value).toBe(false)
    })

    it('does not open a microphone when cancelled while it is published again', async () => {
      const answers = await loseMicrophones()
      const { localParticipant } = room(0)
      const { track: micTrack } = Array.from(
        localParticipant.trackPublications.values()
      )[0] as { track: InstanceType<typeof fake.FakeTrack> }
      await localParticipant.unpublishTrack(micTrack, false)
      const publishing = defer()
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })

      const unmuting = sdk.toggleMicTrack()
      await sdk.toggleMicTrack()
      publishing.resolve()
      await unmuting

      expect(answers).toHaveLength(0)
      expect(sdk.isMicOn.value).toBe(false)
    })

    it('tells about the default microphone when it is used, not when unmuting was cancelled', async () => {
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      onTestFinished(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const first = microphone()
      const missing = new DOMException('', 'OverconstrainedError')
      const found = defer<Stream>()
      getUserMedia
        .mockResolvedValueOnce(first)
        .mockRejectedValueOnce(missing)
        .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        .mockRejectedValueOnce(missing)
        .mockReturnValueOnce(found.promise)
        .mockRejectedValueOnce(missing)
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

      const unmuting = sdk.toggleMicTrack()
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(5))
      await sdk.toggleMicTrack()
      const unused = microphone()
      found.resolve(unused)
      await unmuting
      expect(sdk.isMicOn.value).toBe(false)
      expect(at(unused.getAudioTracks(), 0).stopped).toBe(true)
      expect(addInfoToast).not.toHaveBeenCalled()

      await sdk.toggleMicTrack()
      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast).toHaveBeenCalledExactlyOnceWith(
        '設定されたマイクが見つからないため、既定のマイクを使用します'
      )
    })

    describe('when the chosen microphone is plugged in again meanwhile', () => {
      const chosen = microphone
      const missing = new DOMException('', 'OverconstrainedError')
      beforeEach(() => {
        rtcSettings.audioInputDeviceId.value = 'mic-a'
      })
      afterEach(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const isStopped = (stream: Stream) =>
        at(stream.getAudioTracks(), 0).stopped

      it.each([
        ['before', true],
        ['after', false]
      ])(
        'uses it even if the default one of a cancelled unmute comes %s it',
        async (_, isDefaultFirst) => {
          const answers = await loseMicrophones()
          getUserMedia.mockRejectedValueOnce(missing)
          const cancelled = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(answers).toHaveLength(1))
          await sdk.toggleMicTrack()
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(answers).toHaveLength(2))

          const [byDefault, byChoice] = [microphone(), chosen()]
          const answer = async (index: number, stream: Stream) => {
            at(answers, index).resolve(stream)
            await new Promise(r => setTimeout(r, 0))
          }
          if (isDefaultFirst) await answer(0, byDefault)
          await answer(1, byChoice)
          if (!isDefaultFirst) await answer(0, byDefault)
          await Promise.all([cancelled, unmuting])

          expect(sdk.isMicOn.value).toBe(true)
          expect([isStopped(byDefault), isStopped(byChoice)]).toEqual([
            true,
            false
          ])
          expect(addInfoToast).not.toHaveBeenCalled()
        }
      )

      it.each([
        ['before', true],
        ['after', false]
      ])(
        'uses it even if the default one taken in the background comes %s it',
        async (_, isDefaultFirst) => {
          const first = microphone()
          const [byDefault, byChoice] = [microphone(), chosen()]
          const [defaultAnswer, choiceAnswer] = [
            defer<Stream>(),
            defer<Stream>()
          ]
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(defaultAnswer.promise)
            .mockReturnValueOnce(choiceAnswer.promise)
          await join('a')
          await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))

          const answer = async (deferred: Deferred<Stream>, stream: Stream) => {
            deferred.resolve(stream)
            await new Promise(r => setTimeout(r, 0))
          }
          if (isDefaultFirst) await answer(defaultAnswer, byDefault)
          await answer(choiceAnswer, byChoice)
          if (!isDefaultFirst) await answer(defaultAnswer, byDefault)
          await unmuting

          expect(sdk.isMicOn.value).toBe(true)
          expect([isStopped(byDefault), isStopped(byChoice)]).toEqual([
            true,
            false
          ])
        }
      )

      it.each([
        ['on', false],
        ['muted', true]
      ])(
        'tells nothing about a failure in the background of a %s microphone when unmuting works',
        async (_, isMuted) => {
          const first = microphone()
          const defaultAnswer = defer<Stream>()
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(defaultAnswer.promise)
          await join('a')
          if (isMuted) await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const choiceAnswer = defer<Stream>()
          getUserMedia.mockReturnValueOnce(choiceAnswer.promise)
          if (!isMuted) await sdk.toggleMicTrack()
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))

          defaultAnswer.resolve(
            Promise.reject(new DOMException('', 'NotFoundError')) as never
          )
          await new Promise(r => setTimeout(r, 0))
          choiceAnswer.resolve(chosen())
          await unmuting

          expect(sdk.isMicOn.value).toBe(true)
          expect(toast.addErrorToast).not.toHaveBeenCalled()
        }
      )

      it('keeps the one taken in the background when unmuting finds no other', async () => {
        const first = microphone()
        const byDefault = microphone()
        const defaultAnswer = defer<Stream>()
        const choiceAnswer = defer<Stream>()
        getUserMedia
          .mockResolvedValueOnce(first)
          .mockRejectedValueOnce(missing)
          .mockReturnValueOnce(defaultAnswer.promise)
          .mockReturnValueOnce(choiceAnswer.promise)
          .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        await join('a')
        await sdk.toggleMicTrack()
        at(first.getAudioTracks(), 0).end()
        await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
        const unmuting = sdk.toggleMicTrack()
        await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
        defaultAnswer.resolve(byDefault)
        await new Promise(r => setTimeout(r, 0))
        choiceAnswer.resolve(Promise.reject(missing) as never)
        await unmuting

        expect(sdk.isMicOn.value).toBe(true)
        expect(isStopped(byDefault)).toBe(false)
        expect(toast.addErrorToast).not.toHaveBeenCalled()
      })

      it.each([
        ['turns on with another one', true],
        ['stays off without another one', false]
      ])(
        '%s when the one taken in the background is unplugged too',
        async (_, hasAnother) => {
          const notFound = new DOMException('', 'NotFoundError')
          const first = microphone()
          const byDefault = microphone()
          const [inBackground, unmute, againInBackground, again] = [
            defer<Stream>(),
            defer<Stream>(),
            defer<Stream>(),
            defer<Stream>()
          ]
          getUserMedia
            .mockResolvedValueOnce(first)
            .mockRejectedValueOnce(missing)
            .mockReturnValueOnce(inBackground.promise)
            .mockReturnValueOnce(unmute.promise)
            .mockReturnValueOnce(againInBackground.promise)
            .mockRejectedValueOnce(notFound)
            .mockReturnValueOnce(again.promise)
            .mockRejectedValue(notFound)
          await join('a')
          await sdk.toggleMicTrack()
          at(first.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3))
          const unmuting = sdk.toggleMicTrack()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
          inBackground.resolve(byDefault)
          await new Promise(r => setTimeout(r, 0))
          at(byDefault.getAudioTracks(), 0).end()
          await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(5))
          unmute.resolve(Promise.reject(missing) as never)
          await new Promise(r => setTimeout(r, 0))
          expect([sdk.isMicOn.value, sdk.isMicStarting.value]).toEqual([
            false,
            true
          ])

          againInBackground.resolve(Promise.reject(missing) as never)
          again.resolve(
            hasAnother ? microphone() : (Promise.reject(missing) as never)
          )
          await unmuting

          expect([sdk.isMicOn.value, sdk.isMicStarting.value]).toEqual([
            hasAnother,
            false
          ])
          expect(toast.addErrorToast).toHaveBeenCalledTimes(hasAnother ? 0 : 1)
        }
      )
    })

    it('tells that the default microphone is used in place of the chosen one', async () => {
      rtcSettings.audioInputDeviceId.value = 'mic-a'
      onTestFinished(() => {
        rtcSettings.audioInputDeviceId.value = ''
      })
      const first = microphone()
      const missing = new DOMException('', 'OverconstrainedError')
      getUserMedia
        .mockResolvedValueOnce(first)
        .mockRejectedValueOnce(missing)
        .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
        .mockRejectedValueOnce(missing)
      await join('a')
      at(first.getAudioTracks(), 0).end()
      await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast).toHaveBeenCalledExactlyOnceWith(
        '設定されたマイクが見つからないため、既定のマイクを使用します'
      )
    })

    it('tells that the microphone is not allowed anymore', async () => {
      await loseMicrophones()
      getUserMedia.mockRejectedValueOnce(
        new DOMException('', 'NotAllowedError')
      )

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      )
    })
  })

  it('shows the microphone as being prepared until another one replaces the unplugged one', async () => {
    const first = microphone()
    const answer = defer<ReturnType<typeof microphone>>()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(answer.promise)
    await join('a')

    at(first.getAudioTracks(), 0).end()
    expect(sdk.isMicStarting.value).toBe(true)
    // 待っている間にミュートしたら、つながってもオンに戻さない
    await sdk.toggleMicTrack()
    expect(sdk.isMicStarting.value).toBe(false)
    answer.resolve(microphone())
    await settle()

    expect(sdk.isMicOn.value).toBe(false)
  })

  it('is still preparing a microphone unplugged while it was being published', async () => {
    const first = microphone()
    const answer = defer<ReturnType<typeof microphone>>()
    getUserMedia
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(answer.promise)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    await joining
    await settle()

    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(true)
    answer.resolve(microphone())
    await settle()
    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it('unmutes a microphone unplugged while it was published again only once another is found', async () => {
    const first = microphone()
    const answers: Deferred<ReturnType<typeof microphone>>[] = []
    getUserMedia.mockResolvedValueOnce(first).mockImplementation(() => {
      const answer = defer<ReturnType<typeof microphone>>()
      answers.push(answer)
      return answer.promise
    })
    await join('a')
    const { localParticipant } = room(0)
    const { track: micTrack } = Array.from(
      localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    const unmuting = sdk.toggleMicTrack()
    await settle()
    expect(sdk.isMicOn.value).toBe(false)
    expect(sdk.isMicStarting.value).toBe(true)

    answers.forEach(answer => answer.resolve(microphone()))
    await unmuting
    expect(sdk.isMicOn.value).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it.each([
    [
      'NotAllowedError',
      'マイクの使用が許可されていません。ブラウザの設定を確認してください'
    ],
    ['NotFoundError', 'マイクが見つかりません。マイクの接続を確認してください'],
    ['NotReadableError', 'マイクの共有に失敗しました']
  ])('tells why the microphone cannot be used (%s)', async (name, message) => {
    getUserMedia.mockRejectedValue(new DOMException('', name))

    await join('a')

    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(message)
  })

  it('switches a microphone unplugged while it was being published', async () => {
    const first = microphone()
    const second = microphone()
    getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const joining = sdk.joinRoom('a')
    await vi.waitFor(() => expect(fake.FakeRoom.instances).toHaveLength(1))
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      at(first.getAudioTracks(), 0).end()
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    await joining
    expect(joinedChannel()).toBe('a')

    await vi.waitFor(() =>
      expect(addInfoToast).toHaveBeenCalledWith(
        'マイクが外れたため、使えるマイクにつなぎ直しました'
      )
    )
    expect(at(second.getAudioTracks(), 0).stopped).toBe(false)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('does not use a microphone allowed after the call was disconnected', async () => {
    const permission = defer<ReturnType<typeof microphone>>()
    getUserMedia.mockImplementationOnce(() => permission.promise)
    const disconnected = vi.fn()
    sdk.qallMitt.on('disconnected', disconnected)
    await join('a')

    room(0).state = 'disconnected'
    room(0).emit(RoomEvent.Disconnected)

    expect(disconnected).toHaveBeenCalledOnce()
    const late = microphone()
    permission.resolve(late)
    await vi.waitFor(() =>
      expect(at(late.getAudioTracks(), 0).stopped).toBe(true)
    )
    expect(room(0).localParticipant.publishTrack).not.toHaveBeenCalled()
    await join('a')
    expect(joinedChannel()).toBe('a')
    sdk.qallMitt.off('disconnected', disconnected)
  })

  it('joins before the microphone is published', async () => {
    const publishing = defer()
    const joining = sdk.joinRoom('a')
    const { localParticipant } = room(0)
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })
    await joining
    expect(joinedChannel()).toBe('a')
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenCalled()
    )
    expect(sdk.isMicStarting.value).toBe(true)
    const [track] = localParticipant.publishTrack.mock.calls[0] ?? []

    // 公開を待つ間に押したら、届く前に止める
    await sdk.toggleMicTrack()
    expect(track?.stopped).toBe(true)
    expect(sdk.isMicStarting.value).toBe(false)

    publishing.resolve()
    await settle()
    expect(localParticipant.trackPublications.size).toBe(0)
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('uses the microphone with the browser suppression if the suppressor cannot be loaded', async () => {
    worklet.supported = true
    rtcSettings.noiseSuppression.value = 'rnnoise'
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createRnnoiseNode.mockRejectedValue(new Error('offline'))
    const gate = { connect: vi.fn() }
    worklet.createNoiseGateNode.mockResolvedValue(gate)
    const raw = new fake.FakeTrack('audio')
    getUserMedia.mockResolvedValue({
      getTracks: () => [raw],
      getAudioTracks: () => [raw]
    })

    await join('a')

    expect(sdk.isMicOn.value).toBe(true)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(gate.connect).toHaveBeenCalled()
    expect(addInfoToast).toHaveBeenCalledTimes(1)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it.each([
    ['rnnoise', 48000],
    ['speex', 44100]
  ] as const)(
    'runs %s at a rate it supports',
    async (suppressor, sampleRate) => {
      fake.FakeAudioContext.deviceSampleRate = 44100
      onTestFinished(() => {
        fake.FakeAudioContext.deviceSampleRate = 48000
      })
      worklet.supported = true
      rtcSettings.noiseSuppression.value = suppressor
      const node = { connect: vi.fn() }
      worklet.createRnnoiseNode.mockResolvedValue(node)
      worklet.createSpeexNode.mockResolvedValue(node)

      await join('a')

      const [context] = [
        ...worklet.createRnnoiseNode.mock.calls,
        ...worklet.createSpeexNode.mock.calls
      ].flat()
      expect(context).toMatchObject({ sampleRate, closed: false })
      expect(microphoneContexts().filter(c => !c.closed)).toEqual([context])
      expect(sdk.isMicOn.value).toBe(true)
    }
  )

  it('does not wait forever for the processing of the microphone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    worklet.supported = true
    rtcSettings.noiseSuppression.value = 'rnnoise'
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createRnnoiseNode.mockReturnValue(new Promise(() => undefined))
    worklet.createNoiseGateNode.mockReturnValue(new Promise(() => undefined))
    await sdk.joinRoom('a')
    expect(sdk.isMicStarting.value).toBe(true)

    await vi.advanceTimersByTimeAsync(5000)

    expect(sdk.isMicOn.value).toBe(true)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(addInfoToast.mock.calls).toEqual([
      ['ノイズ抑制を使えなかったため、ブラウザのノイズ抑制を使います'],
      ['ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います']
    ])
  })

  it('asks the browser to suppress noise where the suppressor cannot run', async () => {
    rtcSettings.noiseSuppression.value = 'speex'

    await join('a')

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: true })
    })
    expect(worklet.createSpeexNode).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(true)
    expect(addInfoToast.mock.calls).toEqual([
      ['ノイズ抑制を使えなかったため、ブラウザのノイズ抑制を使います']
    ])
  })

  it.each([
    [
      -50,
      [['ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います']]
    ],
    [-100, []]
  ])(
    'tells the user if a noise gate of %s dB cannot run here',
    async (threshold, notices) => {
      rtcSettings.noiseGateThreshold.value = threshold

      await join('a')

      expect(worklet.createNoiseGateNode).not.toHaveBeenCalled()
      expect(sdk.isMicOn.value).toBe(true)
      expect(addInfoToast.mock.calls).toEqual(notices)
    }
  )

  it('uses the microphone without the noise gate if it cannot be loaded', async () => {
    worklet.supported = true
    rtcSettings.noiseGateThreshold.value = -50
    worklet.createNoiseGateNode.mockRejectedValue(new Error('offline'))

    await join('a')

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ noiseSuppression: false })
    })
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
    const notice =
      'ノイズゲートを使えなかったため、ノイズゲートなしでマイクを使います'
    expect(addInfoToast.mock.calls).toEqual([[notice]])

    // 同じ通話でマイクを用意し直しても、もう知らせない
    const { localParticipant } = room(0)
    const [publication] = localParticipant.trackPublications.values()
    await localParticipant.unpublishTrack(
      (publication as { track: InstanceType<typeof fake.FakeTrack> }).track
    )
    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
    expect(worklet.createNoiseGateNode).toHaveBeenCalledTimes(2)
    expect(addInfoToast.mock.calls).toEqual([[notice]])

    await join('b')
    expect(addInfoToast.mock.calls).toEqual([[notice], [notice]])
  })

  it('releases a microphone still being acquired when leaving', async () => {
    const microphoneTrack = new fake.FakeTrack('audio')
    const acquiring = defer<unknown>()
    getUserMedia.mockImplementation(async () => acquiring.promise)
    await join('a')
    expect(getUserMedia).toHaveBeenCalled()

    await sdk.leaveRoom()
    expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    acquiring.resolve({
      getTracks: () => [microphoneTrack],
      getAudioTracks: () => [microphoneTrack]
    })

    await settle()
    expect(microphoneTrack.stopped).toBe(true)
    expect(microphoneContexts().map(c => c.closed)).toEqual([true])
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toEqual([])
  })

  it('mutes the microphone of the current call', async () => {
    await join('a')
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    const { mute, unmute } = micPublication.track
    expect(sdk.isMicOn.value).toBe(true)

    await sdk.toggleMicTrack()
    expect(mute).toHaveBeenCalledOnce()
    expect(sdk.isMicOn.value).toBe(false)
    await sdk.toggleMicTrack()
    expect(unmute).toHaveBeenCalledOnce()
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('turns the microphone off when LiveKit withdraws it', async () => {
    await join('a')
    expect(sdk.isMicOn.value).toBe(true)
    const { localParticipant } = room(0)
    const [published] = localParticipant.trackPublications.values()
    const { track } = published as {
      track: InstanceType<typeof fake.FakeTrack>
    }

    await localParticipant.unpublishTrack(track)
    expect(sdk.isMicOn.value).toBe(false)
    expect(localParticipant.publishTrack).toHaveBeenCalledOnce()

    await sdk.toggleMicTrack()
    expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('shows the microphone as off when LiveKit mutes it', async () => {
    await join('a')
    const [published] = room(0).localParticipant.trackPublications.values()
    const { track } = published as {
      track: InstanceType<typeof fake.FakeTrack>
    }

    track.setMuted(true)
    expect(sdk.isMicOn.value).toBe(false)
    track.setMuted(false)
    expect(sdk.isMicOn.value).toBe(true)
  })

  it('sends sound again after the browser stopped the microphone', async () => {
    await join('a')
    const context = at(microphoneContexts(), 0)
    // 電話などで止められると、操作するまで動かせない
    context.state = 'interrupted'

    document.dispatchEvent(new Event('pointerup'))
    await vi.waitFor(() => expect(context.state).toBe('running'))

    context.state = 'interrupted'
    await sdk.leaveRoom({ silent: true })
    document.dispatchEvent(new Event('pointerup'))
    await settle()
    expect(context.state).toBe('interrupted')
  })

  it('shows the microphone as it is when muting fails', async () => {
    await join('a')
    const micPublication = Array.from(
      room(0).localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    micPublication.track.mute.mockRejectedValueOnce(new Error('failed'))

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledOnce()
  })

  it('does not turn the microphone on before it exists', async () => {
    getUserMedia.mockRejectedValue(
      new DOMException('denied', 'NotAllowedError')
    )
    await join('a')

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(false)
  })

  it('prepares the microphone again when it could not be prepared', async () => {
    getUserMedia.mockRejectedValueOnce(
      new DOMException('denied', 'NotAllowedError')
    )
    await join('a')
    expect(sdk.isMicOn.value).toBe(false)

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toHaveLength(1)
  })

  it('cancels the microphone being prepared from the button', async () => {
    const acquiring = defer<ReturnType<typeof microphone>>()
    getUserMedia.mockImplementationOnce(async () => acquiring.promise)
    await join('a')
    expect(sdk.isMicStarting.value).toBe(true)

    await sdk.toggleMicTrack()
    expect(sdk.isMicStarting.value).toBe(false)
    const late = microphone()
    acquiring.resolve(late)
    await settle()

    expect(at(late.getAudioTracks(), 0).stopped).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toEqual([])
    expect(sdk.isMicOn.value).toBe(false)

    await sdk.toggleMicTrack()
    expect(sdk.isMicOn.value).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish audio'))).toHaveLength(1)
  })

  it('keeps showing the microphone as being prepared when a cancelled one arrives', async () => {
    const answers: ((stream: ReturnType<typeof microphone>) => void)[] = []
    getUserMedia.mockImplementation(
      () => new Promise(resolve => answers.push(resolve))
    )
    await join('a')
    await sdk.toggleMicTrack()
    void sdk.toggleMicTrack()
    await vi.waitFor(() => expect(answers).toHaveLength(2))

    answers[0]?.(microphone())
    await settle()

    expect(sdk.isMicStarting.value).toBe(true)
    answers[1]?.(microphone())
    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(true))
    expect(sdk.isMicStarting.value).toBe(false)
  })

  it('publishes the microphone again when LiveKit could not republish it', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    // 公開し直しに失敗すると、止めずに外したままになる
    await localParticipant.unpublishTrack(micTrack, false)

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() =>
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { track: unknown }).track === micTrack
        )
      ).toBe(true)
    )
    expect(sdk.isMicOn.value).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  it('turns off the microphone it cannot publish again, and publishes it from the button', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    await localParticipant.unpublishTrack(micTrack, false)
    failToPublish()

    room(0).emit(RoomEvent.Reconnected)

    await vi.waitFor(() => expect(sdk.isMicOn.value).toBe(false))
    expect(micTrack.isMuted).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledWith(
      '再接続でマイクを共有できなかったため、マイクをオフにしました'
    )

    await sdk.toggleMicTrack()

    expect(sdk.isMicOn.value).toBe(true)
    expect(micTrack.isMuted).toBe(false)
    expect(
      Array.from(localParticipant.trackPublications.values()).some(
        p => (p as { track: unknown }).track === micTrack
      )
    ).toBe(true)
  })

  describe('when LiveKit stops the microphone it could not publish', () => {
    const lostOnReconnect =
      '再接続でマイクを共有できなかったため、マイクをオフにしました'

    /** 再接続で外れたマイクの公開が、つながらないまま待っているところまで進める */
    const loseMicrophone = async () => {
      const { localParticipant } = room(0)
      const [lost] = publishedTracks()
      if (!lost) throw new Error('The microphone is not published')
      await localParticipant.unpublishTrack(lost, false)
      const publish = localParticipant.publishTrack.getMockImplementation()
      const waiting = defer()
      localParticipant.publishTrack.mockImplementation(async track => {
        if (track !== lost) return publish?.(track) as never
        await waiting.promise
        track.stop()
        throw new Error('publishing rejected as engine not connected')
      })
      onTestFinished(() => {
        if (publish) localParticipant.publishTrack.mockImplementation(publish)
      })
      const timeOut = async () => {
        waiting.resolve()
        await settle()
      }
      return { lost, timeOut }
    }
    /** 次に押したら、マイクを取り直して使えるか */
    const expectNewMicrophone = async () => {
      getUserMedia.mockClear()
      toast.addErrorToast.mockClear()
      await sdk.toggleMicTrack()
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(sdk.isMicOn.value).toBe(true)
      expect(publishedTracks().map(t => t.stopped)).toEqual([false])
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }

    /** 使えなくなったマイクを持ち続けていないか */
    const expectReleased = () =>
      expect(microphoneContexts().map(c => c.closed)).toEqual([true])

    it('takes a new one after the reconnect could not publish it', async () => {
      await join('a')
      const { timeOut } = await loseMicrophone()

      room(0).emit(RoomEvent.Reconnected)
      await timeOut()

      expect(sdk.isMicOn.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostOnReconnect]])
      expectReleased()
      await expectNewMicrophone()
    })

    it('takes a new one after unmuting could not publish it', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { timeOut } = await loseMicrophone()

      const unmuting = sdk.toggleMicTrack()
      await timeOut()
      await unmuting

      expect(sdk.isMicOn.value).toBe(false)
      expect(sdk.isMicStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['マイクの共有に失敗しました']
      ])
      expectReleased()
      await expectNewMicrophone()
    })

    it('says nothing about the unmute that was cancelled, and takes a new one', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { timeOut } = await loseMicrophone()

      const unmuting = sdk.toggleMicTrack()
      await sdk.toggleMicTrack()
      await timeOut()
      await unmuting

      expect(toast.addErrorToast).not.toHaveBeenCalled()
      expectReleased()
      await expectNewMicrophone()
    })

    it.each([['before'], ['after']])(
      'tells once when unmuting began %s the reconnect and both waited for it',
      async order => {
        await join('a')
        await sdk.toggleMicTrack()
        const { timeOut } = await loseMicrophone()

        if (order === 'after') room(0).emit(RoomEvent.Reconnected)
        const unmuting = sdk.toggleMicTrack()
        if (order === 'before') room(0).emit(RoomEvent.Reconnected)
        await timeOut()
        await unmuting

        expect(sdk.isMicOn.value).toBe(false)
        expect(toast.addErrorToast).toHaveBeenCalledOnce()
        await expectNewMicrophone()
      }
    )

    it('takes a new one from the button before the reconnect ends', async () => {
      await join('a')
      await sdk.toggleMicTrack()
      const { lost } = await loseMicrophone()
      lost.stop()

      await expectNewMicrophone()
      room(0).emit(RoomEvent.Reconnected)
      await settle()

      expect(sdk.isMicOn.value).toBe(true)
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('is only turned off by the button that showed it as on', async () => {
      await join('a')
      const { lost } = await loseMicrophone()
      lost.stop()
      expect(sdk.isMicOn.value).toBe(true)
      getUserMedia.mockClear()

      await sdk.toggleMicTrack()

      expect(sdk.isMicOn.value).toBe(false)
      expect(getUserMedia).not.toHaveBeenCalled()
      expectReleased()
      await expectNewMicrophone()
    })

    it('says nothing after the call was left', async () => {
      await join('a')
      const { timeOut } = await loseMicrophone()

      room(0).emit(RoomEvent.Reconnected)
      await settle()
      await sdk.leaveRoom({ silent: true })
      await timeOut()

      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })
  })

  it('tells only once that unmuting could not publish the microphone again', async () => {
    await join('a')
    await sdk.toggleMicTrack()
    const { localParticipant } = room(0)
    const [micTrack] = publishedTracks()
    if (!micTrack) throw new Error('The microphone is not published')
    await localParticipant.unpublishTrack(micTrack, false)
    const publishing = defer()
    localParticipant.publishTrack
      .mockImplementationOnce(async () => {
        await publishing.promise
        throw new Error('disconnected')
      })
      .mockRejectedValue(new Error('timeout'))
    const publish = localParticipant.publishTrack.getMockImplementation()
    onTestFinished(() => {
      if (publish) localParticipant.publishTrack.mockImplementation(publish)
    })

    const unmuting = sdk.toggleMicTrack()
    room(0).emit(RoomEvent.Reconnected)
    await settle()
    publishing.resolve()
    await unmuting

    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['マイクの共有に失敗しました']
    ])
  })

  it('keeps the microphone off when it cannot be published from the button', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const micTrack = (
      Array.from(localParticipant.trackPublications.values())[0] as {
        track: InstanceType<typeof fake.FakeTrack>
      }
    ).track
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    failToPublish()

    await sdk.toggleMicTrack()

    expect(micTrack.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
    expect(toast.addErrorToast).toHaveBeenLastCalledWith(
      'マイクの共有に失敗しました'
    )
  })

  it('stays muted when the button cancels unmuting while it is published again', async () => {
    await join('a')
    const { localParticipant } = room(0)
    const { track: micTrack } = Array.from(
      localParticipant.trackPublications.values()
    )[0] as { track: InstanceType<typeof fake.FakeTrack> }
    await sdk.toggleMicTrack()
    await localParticipant.unpublishTrack(micTrack, false)
    const publishing = defer()
    const publish = localParticipant.publishTrack.getMockImplementation()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return await publish(track)
    })

    const unmuting = sdk.toggleMicTrack()
    await sdk.toggleMicTrack()
    publishing.resolve()
    await unmuting

    expect(micTrack.unmute).not.toHaveBeenCalled()
    expect(sdk.isMicOn.value).toBe(false)
  })

  it('does not report a fallback microphone that is not used', async () => {
    rtcSettings.audioInputDeviceId.value = 'missing'
    const fallback = defer<unknown>()
    getUserMedia.mockImplementation(
      async (constraints: { audio: MediaTrackConstraints }) => {
        if (constraints.audio.deviceId) {
          throw new DOMException('missing', 'OverconstrainedError')
        }
        return fallback.promise
      }
    )
    try {
      const joining = sdk.joinRoom('a')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
      await sdk.leaveRoom()
      fallback.resolve(microphone())
      await joining
      await settle()
      expect(addInfoToast).not.toHaveBeenCalled()

      getUserMedia.mockImplementation(
        async (constraints: { audio: MediaTrackConstraints }) => {
          if (constraints.audio.deviceId) {
            throw new DOMException('missing', 'OverconstrainedError')
          }
          return microphone()
        }
      )
      await join('b')
      expect(addInfoToast).toHaveBeenCalledOnce()
    } finally {
      rtcSettings.audioInputDeviceId.value = ''
    }
  })

  it('does not ask for the default microphone after leaving', async () => {
    rtcSettings.audioInputDeviceId.value = 'missing'
    let rejectSelected: (e: unknown) => void = () => undefined
    const selected = new Promise((_, reject) => {
      rejectSelected = reject
    })
    getUserMedia.mockImplementation(
      async (constraints: { audio: MediaTrackConstraints }) =>
        constraints.audio.deviceId ? selected : microphone()
    )
    try {
      const joining = sdk.joinRoom('a')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
      await sdk.leaveRoom()
      rejectSelected(new DOMException('missing', 'NotFoundError'))

      await joining
      await settle()
      expect(getUserMedia).toHaveBeenCalledOnce()
    } finally {
      rtcSettings.audioInputDeviceId.value = ''
    }
  })
})
