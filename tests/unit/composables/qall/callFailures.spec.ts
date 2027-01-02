import { isRef } from 'vue'

import { RoomEvent, Track } from 'livekit-client'

const {
  createLocalScreenTracks,
  fake,
  getUserMedia,
  microphone,
  microphoneContexts,
  sdk,
  setCanPublish,
  stubBrowserApis,
  stubMediaApis,
  toast
} = await vi.hoisted(() => import('./callSetup'))

describe('useLiveKitSDK with injected failures', () => {
  type FakeTrackInstance = InstanceType<typeof fake.FakeTrack>
  const isCamera = (t: FakeTrackInstance) => t.source === 'camera'
  const isScreen = (t: FakeTrackInstance) => t.source.startsWith('screen_share')
  const image = new File(['x'], 'background.png', { type: 'image/png' })
  const video = new File(['x'], 'background.mp4', { type: 'video/mp4' })
  const tick = () => new Promise(r => setImmediate(r))
  const ticks = async (count: number) => {
    for (let i = 0; i < count; i++) await tick()
  }

  /** 公開している表示の状態すべて。状態が増えても、そのまま確かめる対象になる */
  const readView = () =>
    Object.fromEntries(
      Object.entries(sdk).flatMap(([name, state]) => {
        if (!isRef(state)) return []
        const value: unknown = state.value
        if (value instanceof Map) {
          return [[name, Array.from(value.keys())]]
        }
        return [[name, Array.isArray(value) ? [...value] : value]]
      })
    )
  const emptyView = readView()
  /** 返ってこない操作は待たずに次へ進む。返ってきたか */
  const step = async (run: () => Promise<unknown>) => {
    const running = run().catch(() => undefined)
    let waited = 0
    let settled = false
    void running.then(() => {
      settled = true
    })
    while (!settled && waited++ < 20) await tick()
    return settled
  }

  const reset = () => {
    fake.reset()
    vi.clearAllMocks()
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        await fake.checkpoint('getUserMedia')
        return constraints.video
          ? { getVideoTracks: () => [new fake.FakeTrack('video', 'camera')] }
          : microphone()
      }
    )
    vi.mocked(createLocalScreenTracks).mockImplementation(async () => {
      await fake.checkpoint('createLocalScreenTracks')
      return [
        new fake.FakeTrack('video', Track.Source.ScreenShare),
        new fake.FakeTrack('audio', Track.Source.ScreenShareAudio)
      ] as never
    })
  }

  const equals = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b)

  type Resource = { label: string; isReleased: () => boolean }
  /** これまでに取ったもの */
  const listResources = (): Map<unknown, Resource> =>
    new Map<unknown, Resource>([
      ...fake.FakeTrack.instances.map(
        t =>
          [
            t,
            { label: `${t.kind} ${t.source}`, isReleased: () => t.stopped }
          ] as const
      ),
      ...fake.FakeProcessor.instances.map(
        p => [p, { label: 'processor', isReleased: () => p.stopped }] as const
      ),
      ...fake.FakeAudioContext.instances.map(
        c =>
          [c, { label: 'audio context', isReleased: () => c.closed }] as const
      ),
      ...fake.FakeRoom.instances.map(
        r =>
          [
            r,
            {
              label: r.name,
              // 切断できなければ、サーバーが気づくまでつながったままになる
              isReleased: () =>
                !r.isConnected || fake.faults.target?.op === 'disconnect'
            }
          ] as const
      ),
      ...Array.from(
        fake.borrowed,
        ([key, label]) =>
          [key, { label, isReleased: () => !fake.borrowed.has(key) }] as const
      )
    ])
  const findUnreleased = (except = new Map<unknown, Resource>()) =>
    Array.from(listResources())
      .filter(([key, r]) => !except.has(key) && !r.isReleased())
      .map(([, r]) => `leaving releases every resource (${r.label})`)

  /** 一通り操作して、守るべきことが破れた箇所を返す */
  const runScenario = async () => {
    const violations: string[] = []
    const expectThat = (label: string, holds: boolean) => {
      if (!holds) violations.push(label)
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await step(() => sdk.joinRoom('a'))
      // マイクと効果音は、参加した後に用意する
      await ticks(20)
      const cameraSettled = await step(() =>
        sdk.addCameraTrack(undefined, 'file', image)
      )
      expectThat(
        'the camera start ends once it settles',
        sdk.isCameraStarting.value === !cameraSettled
      )
      const shareSettled = await step(() => sdk.addScreenShareTrack())
      expectThat(
        'the screen share start ends once it settles',
        sdk.isScreenShareStarting.value === !shareSettled
      )
      const current = fake.FakeRoom.instances[0]
      // LiveKitは、公開し直しが終わるまで、つながり直したと知らせない
      const isReconnected =
        !!current && (await step(() => current.republishAllTracks()))
      if (isReconnected) current.emit(RoomEvent.Reconnected)
      await ticks(20)
      // 公開が返ってこなければ、1回目で取り消し、2回目で使えるようになる
      for (let i = 0; i < 3 && !sdk.isMicOn.value; i++) {
        await step(() => sdk.toggleMicTrack())
      }
      expectThat(
        'the microphone can be turned on after a failure',
        sdk.isMicOn.value || !sdk.session.value?.joined.value
      )
      const microphoneInUse: unknown = sdk.session.value?.microphone?.track
      expectThat(
        'the microphone shown as on is live and published',
        !isReconnected ||
          !sdk.isMicOn.value ||
          fake.FakeTrack.instances.some(
            t =>
              t === microphoneInUse &&
              !t.stopped &&
              current?.localParticipant.trackPublications.has(t.sid ?? '')
          )
      )

      await step(() => sdk.stopCamera())
      expectThat(
        'stopCamera stops every camera',
        fake.FakeTrack.instances.filter(isCamera).every(t => t.stopped)
      )
      expectThat(
        'stopCamera stops every processor',
        fake.FakeProcessor.instances.every(p => p.stopped)
      )
      expectThat('stopCamera turns the camera off', !sdk.isCameraOn.value)
      expectThat(
        'stopCamera ends the camera start',
        !sdk.isCameraStarting.value
      )

      await step(() => sdk.addCameraTrack(undefined, 'file', video))
      await step(() => sdk.stopScreenShare())
      // 取り下げが返ってこないときは、待ちを打ち切ってから対応を消す
      await vi.advanceTimersByTimeAsync(3000)
      expectThat(
        'stopScreenShare stops every screen share track',
        fake.FakeTrack.instances.filter(isScreen).every(t => t.stopped)
      )
      expectThat(
        'stopScreenShare turns sharing off',
        !sdk.isScreenSharing.value
      )
      expectThat(
        'stopScreenShare ends the screen share start',
        !sdk.isScreenShareStarting.value
      )
      // 消す更新そのものが失敗したときは残りうる
      const clearingFailed =
        fake.faults.target?.op === 'setAttributes' &&
        fake.faults.target.mode !== 'late'
      expectThat(
        'stopScreenShare leaves no pairing',
        clearingFailed ||
          Object.keys(current?.localParticipant.attributes ?? {}).length === 0
      )

      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
      violations.push(...findUnreleased())
      const view = readView()
      for (const name of Object.keys(emptyView)) {
        expectThat(
          `leaving resets ${name}`,
          equals(view[name], emptyView[name])
        )
      }
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  /** 通話の操作のどこかが返ってこない間に、次の通話へ移る。次の通話に触れた箇所を返す */
  const runSwitch = async () => {
    const violations: string[] = []
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const operations = [
        () => sdk.joinRoom('a'),
        () => ticks(20),
        () => sdk.addCameraTrack(undefined, 'file', image),
        () => sdk.addScreenShareTrack(),
        async () => fake.FakeRoom.instances[0]?.republishAllTracks(),
        () => sdk.stopCamera(),
        () => sdk.addCameraTrack(undefined, 'file', video),
        () => sdk.stopScreenShare()
      ]
      for (const operation of operations) {
        if (fake.faults.fired) break
        await step(operation)
      }

      const previous = listResources()
      await step(() => sdk.joinRoom('b'))
      await ticks(20)
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.addScreenShareTrack())
      const next = fake.FakeRoom.instances.at(-1)
      const speaker = { identity: 'speaker_b', attributes: {} }
      next?.remoteParticipants.set(speaker.identity, speaker)
      next?.emit(RoomEvent.ActiveSpeakersChanged, [speaker])
      const current = new Map(
        Array.from(listResources()).filter(([key]) => !previous.has(key))
      )
      const read = () => ({
        view: JSON.stringify(readView()),
        published: JSON.stringify([
          ...(next?.localParticipant.trackPublications.keys() ?? [])
        ]),
        attributes: JSON.stringify(next?.localParticipant.attributes),
        released: JSON.stringify(
          Array.from(current.values(), r => [r.label, r.isReleased()])
        ),
        toasts: toast.addErrorToast.mock.calls.length
      })
      const before = read()
      if (next?.name !== 'room2' || !next.isConnected) {
        violations.push('the next call did not start')
      }

      fake.faults.release()
      await ticks(30)
      await vi.runAllTimersAsync()
      await ticks(10)

      const after = read()
      for (const key of [
        'view',
        'published',
        'attributes',
        'released',
        'toasts'
      ] as const) {
        if (after[key] !== before[key]) {
          violations.push(`${key}: ${before[key]} -> ${after[key]}`)
        }
      }
      violations.push(...findUnreleased(current))
      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  /** 発言権限の取り消しと付け直しを繰り返して、守るべきことが破れた箇所を返す */
  const runWebinarScenario = async () => {
    const violations: string[] = []
    const expectThat = (label: string, holds: boolean) => {
      if (!holds) violations.push(label)
    }
    const settle = async () => {
      for (let i = 0; i < 20; i++) await tick()
    }
    const changePermission = async (canPublish: boolean) => {
      // つながらなかった通話には届かない
      if (!fake.FakeRoom.instances[0]?.isConnected) return false
      setCanPublish(0, canPublish)
      await settle()
      return true
    }
    const expectRevoked = (when: string) => {
      fake.FakeTrack.instances
        .filter(t => !t.stopped)
        .forEach(t =>
          violations.push(`${when} stops every track (${t.kind} ${t.source})`)
        )
      expectThat(
        `${when} closes the microphone contexts`,
        microphoneContexts().every(c => c.closed)
      )
      expectThat(
        `${when} turns everything off`,
        !sdk.isMicOn.value &&
          !sdk.isCameraOn.value &&
          !sdk.isScreenSharing.value &&
          !sdk.isMicStarting.value &&
          !sdk.isCameraStarting.value &&
          !sdk.isScreenShareStarting.value
      )
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await step(() => sdk.joinRoom('a'))
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.addScreenShareTrack())
      if (await changePermission(false)) expectRevoked('revoking')

      // 付け直してマイクを始めた直後、公開を待たずに取り消す
      if (await changePermission(true)) void sdk.toggleMicTrack()
      if (await changePermission(false))
        expectRevoked('revoking during a start')

      if (await changePermission(true)) await step(() => sdk.toggleMicTrack())
      await step(() => sdk.addCameraTrack(undefined, 'original'))
      await step(() => sdk.leaveRoom())
      await vi.runAllTimersAsync()
      fake.FakeTrack.instances
        .filter(t => !t.stopped)
        .forEach(t =>
          violations.push(`leaving stops every track (${t.kind} ${t.source})`)
        )
      expectThat(
        'leaving closes every audio context',
        fake.FakeAudioContext.instances.every(c => c.closed)
      )
    } finally {
      vi.useRealTimers()
    }
    return violations
  }

  beforeAll(() => {
    stubBrowserApis()
    stubMediaApis()
  })

  afterAll(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['calls', runScenario],
    ['webinar permission changes', runWebinarScenario]
  ])(
    'keeps every guarantee in %s when any LiveKit or media call fails or hangs',
    async (_, scenario) => {
      reset()
      const clean = await scenario()
      expect(clean).toEqual([])
      const callCounts = new Map(fake.faults.counts)
      expect(callCounts.size).toBeGreaterThan(5)

      const findings: string[] = []
      for (const [op, count] of callCounts) {
        for (let index = 1; index <= count; index++) {
          const modes = [
            'reject',
            'rejectTwice',
            'hang',
            ...(fake.faults.lateOps.has(op) ? (['late'] as const) : []),
            ...(fake.faults.stopOps.has(op) ? (['stop'] as const) : [])
          ] as const
          for (const mode of modes) {
            reset()
            fake.faults.target = { op, index, mode }
            const violations = await scenario()
            if (!fake.faults.fired) {
              violations.push('the fault was not injected')
            }
            findings.push(
              ...violations.map(v => `${op}#${index} ${mode}: ${v}`)
            )
          }
        }
      }
      fake.faults.target = undefined
      expect(findings).toEqual([])
    }
  )

  it('does not touch the next call wherever the previous one was left', async () => {
    reset()
    await runScenario()
    const callCounts = new Map(fake.faults.counts)

    const findings: string[] = []
    let switched = 0
    for (const [op, count] of callCounts) {
      for (let index = 1; index <= count; index++) {
        reset()
        fake.faults.target = { op, index, mode: 'hold' }
        const violations = await runSwitch()
        if (fake.faults.fired) switched++
        findings.push(...violations.map(v => `${op}#${index}: ${v}`))
      }
    }
    fake.faults.target = undefined
    expect(findings).toEqual([])
    expect(switched).toBeGreaterThan(20)
  })
})
