import { RoomEvent, Track } from 'livekit-client'

const {
  at,
  createLocalScreenTracks,
  defer,
  fake,
  getDisplayMedia,
  getUserMedia,
  join,
  microphone,
  publishedTracks,
  room,
  sdk,
  setUpCallTests,
  settle,
  stubBrowserApis,
  toast
} = await vi.hoisted(() => import('./callSetup'))

const screenOf = (track: InstanceType<typeof fake.FakeTrack>) => ({
  getTracks: () => [track],
  getVideoTracks: () => [track]
})

describe('the camera of a call', () => {
  setUpCallTests()

  it.each([
    ['fails', true],
    ['finishes', false]
  ])(
    'stops a camera being published right away, even if the publish %s later',
    async (_, fails) => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementation(async track => {
        await publishing.promise
        if (fails || !publish) throw new Error('publish failed')
        return await publish(track)
      })
      const starting = sdk.addCameraTrack(undefined, 'blur')
      await vi.waitFor(() =>
        expect(
          localParticipant.publishTrack.mock.calls.some(
            ([track]) => track.source === 'camera'
          )
        ).toBe(true)
      )

      await sdk.stopCamera()
      // 公開の結果を待たずに、手元のカメラは止まる
      expect(cameraTrack.stopped).toBe(true)
      expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
      publishing.resolve()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraOn.value).toBe(false)
      expect(localParticipant.trackPublications.size).toBe(1)
      // 自分で止めたので、公開が失敗しても知らせない
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    }
  )

  it('stops the camera whose background processing broke', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })
    await sdk.addCameraTrack(undefined, 'blur')
    expect(sdk.isCameraOn.value).toBe(true)

    at(fake.FakeProcessor.instances, 0).output?.end()

    await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
    expect(camera.stopped).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      '背景を加工できなくなったため、カメラを止めました'
    )
  })

  it.each(['original', 'blur'] as const)(
    'stops a camera that is unplugged (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      await sdk.addCameraTrack(undefined, background)
      expect(sdk.isCameraOn.value).toBe(true)

      cameraTrack.end()

      await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)
      expect(
        Array.from(room(0).localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledWith(
        'カメラが使えなくなったため、カメラを止めました'
      )
    }
  )

  it.each(['original', 'blur'] as const)(
    'stops a camera unplugged while it was being published (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        cameraTrack.end()
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })

      await expect(sdk.addCameraTrack(undefined, background)).resolves.toBe(
        false
      )

      expect(sdk.isCameraOn.value).toBe(false)
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast).toHaveBeenCalledWith(
        'カメラが使えなくなったため、カメラを止めました'
      )
    }
  )

  it.each(['original', 'blur'] as const)(
    'does not wait for the publication of a camera that is unplugged (%s)',
    async background => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })
      const starting = sdk.addCameraTrack(undefined, background)
      await vi.waitFor(() =>
        expect(localParticipant.publishTrack).toHaveBeenCalledTimes(2)
      )
      cameraTrack.end()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(fake.FakeProcessor.instances.every(p => p.stopped)).toBe(true)

      publishing.resolve()
      await settle()
      expect(sdk.isCameraOn.value).toBe(false)
      expect(
        Array.from(localParticipant.trackPublications.values()).some(
          p => (p as { source: string }).source === 'camera'
        )
      ).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([
        ['カメラが使えなくなったため、カメラを止めました']
      ])
    }
  )

  it('ends a camera start whose background video is still loading when leaving', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    const screenTrack = new fake.FakeTrack('video', 'screen')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    getDisplayMedia.mockResolvedValue(screenOf(screenTrack))
    // jsdomの動画は読み込みを終えないので、背景の読み込み待ちのまま退出する
    const starting = sdk.addCameraTrack(undefined, 'screen')
    await vi.waitFor(() => expect(fake.FakeProcessor.instances.length).toBe(1))

    await sdk.leaveRoom({ silent: true })

    await expect(starting).resolves.toBe(false)
    expect(cameraTrack.stopped).toBe(true)
    expect(screenTrack.stopped).toBe(true)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('when the screen behind the camera stops being shared', () => {
    const lostMessage = '背景に映す画面の共有が終わったため、カメラを止めました'
    const publishedCameras = () =>
      Array.from(room(0).localParticipant.trackPublications.values()).filter(
        p => (p as { source: string }).source === 'camera'
      )
    const prepare = async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      const screen = new fake.FakeTrack('video', 'screen')
      const permission = defer()
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) => {
          if (!constraints.video) return microphone()
          await permission.promise
          return { getVideoTracks: () => [camera] }
        }
      )
      getDisplayMedia.mockResolvedValue(screenOf(screen))
      const starting = sdk.addCameraTrack(undefined, 'screen')
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
      return { camera, screen, permission, starting }
    }
    const loadBackground = async () => {
      await vi.waitFor(() => expect(createdVideos()).toHaveLength(1))
      at(createdVideos(), 0).dispatchEvent(new Event('loadedmetadata'))
    }
    let createdVideos: () => HTMLVideoElement[]

    beforeEach(() => {
      stubBrowserApis()
      fake.faults.target = { op: 'loadVideo', index: 1, mode: 'hang' }
      const create = vi.mocked(document.createElement)
      create.mockClear()
      createdVideos = () =>
        create.mock.results
          .map(r => r.value as HTMLElement)
          .filter(e => e instanceof HTMLVideoElement)
    })
    afterEach(() => {
      vi.restoreAllMocks()
      vi.stubGlobal('AudioContext', fake.FakeAudioContext)
    })

    it('does not wait for the camera permission', async () => {
      const { camera, screen, permission, starting } = await prepare()
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])

      // 後から許可されたカメラは、使わずに止める
      permission.resolve()
      await vi.waitFor(() => expect(camera.stopped).toBe(true))
      expect(fake.FakeProcessor.instances).toEqual([])
      expect(publishedCameras()).toEqual([])
    })

    it('gives the camera back when it ends before the background is ready', async () => {
      const { camera, screen, permission, starting } = await prepare()
      permission.resolve()
      await vi.waitFor(() => expect(createdVideos()).toHaveLength(1))
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraStarting.value).toBe(false)
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })

    it('does not publish the last picture while another video is being published', async () => {
      const { camera, screen, permission, starting } = await prepare()
      const publishing = defer()
      const { localParticipant } = room(0)
      const publish = localParticipant.publishTrack.getMockImplementation()
      localParticipant.publishTrack.mockImplementationOnce(async track => {
        await publishing.promise
        if (!publish) throw new Error('publishTrack is not implemented')
        return await publish(track)
      })
      vi.mocked(createLocalScreenTracks).mockResolvedValue([
        new fake.FakeTrack('video', Track.Source.ScreenShare)
      ] as never)
      const sharing = sdk.addScreenShareTrack()
      permission.resolve()
      await loadBackground()
      await settle()
      screen.end()

      await expect(starting).resolves.toBe(false)
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraStarting.value).toBe(false)
      publishing.resolve()
      await expect(sharing).resolves.toBe(true)
      await settle()
      expect(
        localParticipant.publishTrack.mock.calls.filter(
          ([track]) => track.source === 'camera'
        )
      ).toEqual([])
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })

    it('stops the camera that is on', async () => {
      const { camera, screen, permission, starting } = await prepare()
      permission.resolve()
      await loadBackground()
      await expect(starting).resolves.toBe(true)
      expect(publishedCameras()).toHaveLength(1)

      screen.end()

      await vi.waitFor(() => expect(sdk.isCameraOn.value).toBe(false))
      expect(camera.stopped).toBe(true)
      expect(publishedCameras()).toEqual([])
      expect(toast.addErrorToast.mock.calls).toEqual([[lostMessage]])
    })
  })

  it('ends a camera start when the camera is unplugged before its picture arrives', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video ? { getVideoTracks: () => [camera] } : microphone()
    )
    fake.faults.target = { op: 'startProcessing', index: 1, mode: 'hang' }
    const onOpened = vi.fn()
    const starting = sdk.addCameraTrack(undefined, 'blur', undefined, onOpened)
    await vi.waitFor(() => expect(fake.faults.fired).toBe(true))
    camera.end()

    await expect(starting).resolves.toBe(false)
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
    expect(at(fake.FakeProcessor.instances, 0).stopped).toBe(true)
    expect(toast.addErrorToast.mock.calls).toEqual([
      ['カメラが使えなくなったため、カメラを止めました']
    ])
  })

  it('keeps a pending camera start to the call it began in', async () => {
    await join('a')
    const camera = defer<{ getVideoTracks: () => unknown[] }>()
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video ? camera.promise : microphone()
    )
    const starting = sdk.addCameraTrack(undefined, 'original')
    expect(sdk.isCameraStarting.value).toBe(true)

    await sdk.leaveRoom()
    await join('b')
    expect(sdk.isCameraStarting.value).toBe(false)

    const cameraTrack = new fake.FakeTrack('video', 'camera')
    camera.resolve({ getVideoTracks: () => [cameraTrack] })
    await expect(starting).resolves.toBe(false)

    expect(cameraTrack.stopped).toBe(true)
    expect(fake.log.filter(l => l.endsWith('publish video'))).toEqual([])
  })

  it('releases the media of a camera that is on when leaving', async () => {
    await join('a')
    const cameraTrack = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) =>
        constraints.video
          ? { getVideoTracks: () => [cameraTrack] }
          : microphone()
    )
    await expect(sdk.addCameraTrack(undefined, 'original')).resolves.toBe(true)
    expect(sdk.isCameraOn.value).toBe(true)

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      await sdk.leaveRoom()
      vi.runAllTimers()
    } finally {
      vi.useRealTimers()
    }

    expect(cameraTrack.stopped).toBe(true)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(fake.FakeAudioContext.instances.every(c => c.closed)).toBe(true)
  })

  it('withdraws a camera stopped while it was being published again', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })
    await sdk.addCameraTrack()
    const { localParticipant } = room(0)
    const camera = publishedTracks().find(t => t.kind === 'video')
    if (!camera) throw new Error('the camera is not published')
    await localParticipant.unpublishTrack(camera, false)
    const publish = localParticipant.publishTrack.getMockImplementation()
    const publishing = defer()
    localParticipant.publishTrack.mockImplementationOnce(async track => {
      await publishing.promise
      if (!publish) throw new Error('publishTrack is not implemented')
      return publish(track)
    })

    room(0).emit(RoomEvent.Reconnected)
    await vi.waitFor(() =>
      expect(localParticipant.publishTrack).toHaveBeenLastCalledWith(
        camera,
        expect.anything()
      )
    )
    await sdk.stopCamera()
    publishing.resolve()
    await settle()

    expect(publishedTracks()).not.toContain(camera)
    expect(sdk.isCameraOn.value).toBe(false)
    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })

  describe('camera background', () => {
    const unreadable =
      '背景のファイルを読み込めないため、カメラを始められませんでした。ほかのファイルを選んでください'
    const file = (type: string) => new File(['x'], 'background', { type })
    const startCamera = async (
      ...[type, backgroundFile]: [
        Parameters<typeof sdk.addCameraTrack>[1],
        File?
      ]
    ) => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })
      const started = await sdk.addCameraTrack(undefined, type, backgroundFile)
      const { startProcessing } = at(fake.FakeProcessor.instances, 0)
      return { started, camera, startProcessing }
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it.each([
      [
        'file',
        file('image/png'),
        { backgroundImage: { close: expect.any(Function) } }
      ],
      ['file', file('video/mp4'), { backgroundImage: expect.any(Object) }],
      ['blur', undefined, { blurRadius: 10 }]
    ] as const)('uses %s (%o)', async (type, backgroundFile, options) => {
      stubBrowserApis()
      const { started, startProcessing } = await startCamera(
        type,
        backgroundFile
      )

      expect(started).toBe(true)
      expect(startProcessing.mock.calls[0]?.[1]).toEqual(options)
    })

    it('publishes the camera as it is when no background is chosen', async () => {
      await join('a')
      const camera = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockResolvedValue({ getVideoTracks: () => [camera] })

      await expect(sdk.addCameraTrack(undefined, 'original')).resolves.toBe(
        true
      )
      expect(fake.FakeProcessor.instances).toEqual([])
      const { calls } = room(0).localParticipant.publishTrack.mock
      expect(calls.at(-1)?.[0]).toMatchObject({ inner: camera })

      await sdk.stopCamera()
      expect(camera.stopped).toBe(true)
      expect(sdk.isCameraOn.value).toBe(false)
    })

    it.each([
      ['no file', undefined, 'カメラの共有に失敗しました'],
      ['a file without a type', file(''), unreadable],
      [
        'a file that is neither an image nor a video',
        file('application/pdf'),
        unreadable
      ]
    ])(
      'does not show the real background for %s',
      async (_, backgroundFile, message) => {
        stubBrowserApis()
        const { started, camera, startProcessing } = await startCamera(
          'file',
          backgroundFile
        )

        expect(started).toBe(false)
        expect(startProcessing).not.toHaveBeenCalled()
        expect(camera.stopped).toBe(true)
        expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(message)
      }
    )

    it.each([
      ['loadVideo', 'video/mp4'],
      ['createImageBitmap', 'image/svg+xml']
    ])('tells that the file cannot be read (%s)', async (op, type) => {
      stubBrowserApis()
      fake.faults.target = { op, index: 1, mode: 'reject' }
      const { started, camera, startProcessing } = await startCamera(
        'file',
        file(type)
      )

      expect(started).toBe(false)
      expect(startProcessing).not.toHaveBeenCalled()
      expect(camera.stopped).toBe(true)
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(unreadable)
      await sdk.leaveRoom({ silent: true })
      expect([...fake.borrowed.values()]).toEqual([])
    })

    it('plays the video without opening it in full screen', async () => {
      stubBrowserApis()
      const { startProcessing } = await startCamera('file', file('video/mp4'))

      expect(startProcessing.mock.calls[0]?.[1]).toMatchObject({
        backgroundImage: { playsInline: true }
      })
    })

    it('gives the video itself, as large as its picture', async () => {
      const { videoSize } = stubBrowserApis()
      const { startProcessing } = await startCamera('file', file('video/mp4'))

      const { backgroundImage: video } = startProcessing.mock.calls[0]?.[1] as {
        backgroundImage: HTMLVideoElement
      }
      expect(video).toBeInstanceOf(HTMLVideoElement)
      expect([video.width, video.height]).toEqual([640, 360])

      // 共有しているウィンドウの大きさは途中で変わる
      Object.assign(videoSize, { width: 300, height: 200 })
      video.dispatchEvent(new Event('resize'))
      expect([video.width, video.height]).toEqual([300, 200])
    })

    it.each(['file', 'screen'] as const)(
      'does not show the real background when the %s has no picture',
      async type => {
        stubBrowserApis().videoSize.width = 0
        const screen = new fake.FakeTrack('video', 'screen')
        getDisplayMedia.mockResolvedValue(screenOf(screen))
        const { started, camera, startProcessing } = await startCamera(
          type,
          file('video/mp4')
        )

        expect(started).toBe(false)
        expect(startProcessing).not.toHaveBeenCalled()
        expect(camera.stopped).toBe(true)
        expect(screen.stopped).toBe(type === 'screen')
        await sdk.leaveRoom({ silent: true })
        expect([...fake.borrowed.values()]).toEqual([])
      }
    )
  })

  it.each([
    ['', undefined],
    [' even if the withdrawal fails', 'reject' as const]
  ])(
    'withdraws a stopped track that LiveKit republishes%s',
    async (_, mode) => {
      await join('a')
      const cameraTrack = new fake.FakeTrack('video', 'camera')
      getUserMedia.mockImplementation(
        async (constraints: MediaStreamConstraints) =>
          constraints.video
            ? { getVideoTracks: () => [cameraTrack] }
            : microphone()
      )
      await sdk.addCameraTrack(undefined, 'original')
      const { localParticipant } = room(0)
      const published = Array.from(
        localParticipant.trackPublications.values(),
        p => (p as { track: InstanceType<typeof fake.FakeTrack> }).track
      ).find(t => t.kind === 'video')
      if (!published) throw new Error('camera is not published')

      // 公開し直しの途中で止めると、止まったトラックが公開される
      await localParticipant.unpublishTrack(published, false)
      await sdk.stopCamera()
      fake.faults.counts.clear()
      if (mode) fake.faults.target = { op: 'unpublishTrack', index: 1, mode }
      const warn = vi.spyOn(console, 'warn').mockReturnValue()
      onTestFinished(() => warn.mockRestore())
      await localParticipant.publishTrack(published)

      await vi.waitFor(() =>
        expect(
          Array.from(localParticipant.trackPublications.values()).some(
            p => (p as { kind: string }).kind === 'video'
          )
        ).toBe(false)
      )
      await settle()
      expect(sdk.isCameraOn.value).toBe(false)
      expect(warn).toHaveBeenCalledTimes(mode ? 1 : 0)
    }
  )

  it('reports a denied camera when the background is a screen', async () => {
    await join('a')
    const screen = new fake.FakeTrack('video')
    getDisplayMedia.mockResolvedValue(screenOf(screen))
    getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        if (constraints.video)
          throw new DOMException('denied', 'NotAllowedError')
        return microphone()
      }
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(screen.stopped).toBe(true)
    expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
      'カメラの使用が許可されていません。ブラウザの設定を確認してください'
    )
  })

  it.each(['OverconstrainedError', 'NotFoundError'])(
    'does not use another camera when the chosen one is gone (%s)',
    async name => {
      await join('a')
      const screen = new fake.FakeTrack('video')
      // 背景の画面を選んでいる間に、選んだカメラが外れた
      getDisplayMedia.mockResolvedValue(screenOf(screen))
      getUserMedia.mockImplementation(
        async ({ video }: MediaStreamConstraints) => {
          const { deviceId } = Object(video)
          if (deviceId?.exact === 'desk') throw new DOMException('', name)
          return {
            getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
          }
        }
      )

      const onOpened = vi.fn()
      await expect(
        sdk.addCameraTrack('desk', 'screen', undefined, onOpened)
      ).resolves.toBe(false)

      expect(onOpened).not.toHaveBeenCalled()
      expect(getUserMedia).toHaveBeenLastCalledWith({
        video: { deviceId: { exact: 'desk' } }
      })
      expect(screen.stopped).toBe(true)
      expect(sdk.isCameraOn.value).toBe(false)
      expect(fake.log).not.toContain('room1.publish video')
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('カメラが見つからない')
      )
    }
  )

  it('lets the browser choose the camera while its ID is not known', async () => {
    await join('a')
    getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [new fake.FakeTrack('video', 'camera')]
    })

    const onOpened = vi.fn()
    await expect(
      sdk.addCameraTrack('', 'original', undefined, onOpened)
    ).resolves.toBe(true)

    expect(getUserMedia).toHaveBeenLastCalledWith({ video: true })
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
  })

  it('tells which camera was opened even if it is lost while being published', async () => {
    await join('a')
    const camera = new fake.FakeTrack('video', 'camera')
    getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [camera] })
    const { publishTrack } = room(0).localParticipant
    publishTrack.mockClear()
    publishTrack.mockReturnValueOnce(new Promise(() => undefined))
    const onOpened = vi.fn()
    const starting = sdk.addCameraTrack('', 'original', undefined, onOpened)
    await vi.waitFor(() => expect(publishTrack).toHaveBeenCalled())

    camera.end()

    await expect(starting).resolves.toBe(false)
    expect(onOpened).toHaveBeenCalledExactlyOnceWith('camera-id')
  })

  it('stays silent when the screen picker for the background is closed', async () => {
    await join('a')
    getDisplayMedia.mockRejectedValue(
      new DOMException('closed', 'NotAllowedError')
    )

    await expect(sdk.addCameraTrack(undefined, 'screen')).resolves.toBe(false)

    expect(toast.addErrorToast).not.toHaveBeenCalled()
  })
})
