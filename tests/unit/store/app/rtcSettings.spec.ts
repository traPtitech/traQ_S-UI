import { IDBFactory } from 'fake-indexeddb'
import { createPinia, setActivePinia } from 'pinia'

const dbName = 'traQ_S-store/app/rtcSettings'

const writeStoredState = (version: number, state: object) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(dbName, version)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('store')
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('store', 'readwrite')
      tx.objectStore('store').put(state, 'key')
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
  })

const readStoredState = () =>
  new Promise<Record<string, unknown>>((resolve, reject) => {
    const req = indexedDB.open(dbName)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const get = db.transaction('store').objectStore('store').get('key')
      get.onsuccess = () => {
        db.close()
        resolve(get.result)
      }
      get.onerror = () => reject(get.error)
    }
  })

describe('rtcSettings migrations', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    vi.resetModules()
    setActivePinia(createPinia())
  })

  it('keeps the loudness of the master volume and drops the RTC toggle', async () => {
    await writeStoredState(4, {
      isEnabled: false,
      masterVolume: 0.8,
      noiseSuppression: 'rnnoise',
      isMute: false
    })

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, noiseSuppression } = useRtcSettings()

    await vi.waitFor(() => expect(masterVolume.value).toBe(0.4))
    expect(noiseSuppression.value).toBe('rnnoise')
    const stored = await readStoredState()
    expect(stored['masterVolume']).toBe(0.4)
    expect(stored).not.toHaveProperty('isEnabled')
    expect(stored).not.toHaveProperty('isMute')
  })

  it('moves the old "none" noise suppression to the browser default', async () => {
    await writeStoredState(3, {
      isEnabled: true,
      masterVolume: 0.5,
      noiseSuppression: 'none',
      isMute: false
    })

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, noiseSuppression } = useRtcSettings()

    await vi.waitFor(() => expect(masterVolume.value).toBe(0.25))
    expect(noiseSuppression.value).toBe('browser')
  })

  it('moves the old "none" an old tab wrote back while the update waited', async () => {
    // 古いタブが閉じるまで版4に上がれず、その間に古い形の設定を書き戻された
    await writeStoredState(4, {
      isEnabled: true,
      masterVolume: 0.5,
      noiseSuppression: 'none',
      isMute: false
    })

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, noiseSuppression } = useRtcSettings()

    await vi.waitFor(() => expect(masterVolume.value).toBe(0.25))
    expect(noiseSuppression.value).toBe('browser')
  })

  it('keeps the settings saved before the mute flag was added', async () => {
    await writeStoredState(2, {
      isEnabled: true,
      masterVolume: 0.8,
      noiseSuppression: 'rnnoise'
    })

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, noiseSuppression } = useRtcSettings()

    await vi.waitFor(() => expect(masterVolume.value).toBe(0.4))
    expect(noiseSuppression.value).toBe('rnnoise')
    expect((await readStoredState())['noiseSuppression']).toBe('rnnoise')
  })

  it.each([
    // 版3への移行のあと、設定を変えていない
    ['only the mute flag', { isMute: false }],
    ['no master volume', { isEnabled: true, noiseSuppression: 'none' }]
  ])(
    'keeps the loudness of the old default when %s was saved',
    async (_, state) => {
      await writeStoredState(3, state)

      const { useRtcSettings } = await import('/@/store/app/rtcSettings')
      const { masterVolume, noiseSuppression } = useRtcSettings()

      await vi.waitFor(() => expect(masterVolume.value).toBe(0.25))
      expect(noiseSuppression.value).toBe('browser')
      const stored = await readStoredState()
      expect(stored['masterVolume']).toBe(0.25)
      expect(stored).not.toHaveProperty('isEnabled')
      expect(stored).not.toHaveProperty('isMute')
    }
  )

  it('halves the master volume only once', async () => {
    // 半分にして書き込んだあと、版を上げる前に別のタブや中断でもう一度走る
    await writeStoredState(4, {
      masterVolume: 0.4,
      noiseSuppression: 'rnnoise'
    })

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, noiseSuppression } = useRtcSettings()

    await vi.waitFor(() => expect(noiseSuppression.value).toBe('rnnoise'))
    expect(masterVolume.value).toBe(0.4)
    expect((await readStoredState())['masterVolume']).toBe(0.4)
  })

  it('does not halve the default for new users', async () => {
    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume } = useRtcSettings()

    await new Promise(resolve => setTimeout(resolve, 100))
    expect(masterVolume.value).toBe(0.5)
  })

  it('lists the microphones while the permission probe is running', async () => {
    let capturing = false
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          capturing = true
          return {
            getTracks: () => [
              {
                stop: () => {
                  capturing = false
                }
              }
            ]
          }
        },
        // 使っている間しか名前を返さないブラウザと同じにする
        enumerateDevices: async () => [
          {
            kind: 'audioinput',
            deviceId: 'mic',
            label: capturing ? 'Microphone' : ''
          }
        ]
      }
    })
    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { ensureDeviceIds, audioInputDeviceId } = useRtcSettings()

    const { signal } = new AbortController()
    await expect(ensureDeviceIds(signal)).resolves.toEqual([
      { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' }
    ])
    expect(audioInputDeviceId.value).toBe('mic')
    expect(capturing).toBe(false)
  })

  describe('when the permission probe is aborted', () => {
    const stop = vi.fn()
    const getUserMedia = vi.fn()
    const enumerateDevices = vi.fn()
    const stream = { getTracks: () => [{ stop }] }

    beforeEach(() => {
      vi.resetAllMocks()
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia, enumerateDevices }
      })
    })

    it('stops the microphone without waiting for the list', async () => {
      let list: (devices: unknown[]) => void = () => undefined
      getUserMedia.mockResolvedValue(stream)
      enumerateDevices.mockReturnValue(new Promise(resolve => (list = resolve)))
      const { useRtcSettings } = await import('/@/store/app/rtcSettings')
      const { ensureDeviceIds, audioInputDeviceId } = useRtcSettings()
      const controller = new AbortController()
      const listing = ensureDeviceIds(controller.signal)
      await vi.waitFor(() => expect(enumerateDevices).toHaveBeenCalled())
      expect(stop).not.toHaveBeenCalled()

      controller.abort()
      expect(stop).toHaveBeenCalled()

      list([{ kind: 'audioinput', deviceId: 'mic', label: 'Microphone' }])
      await expect(listing).resolves.toBeUndefined()
      expect(audioInputDeviceId.value).toBe('')
    })

    it('stops a microphone that is allowed later', async () => {
      let allow: (value: unknown) => void = () => undefined
      getUserMedia.mockReturnValue(new Promise(resolve => (allow = resolve)))
      const { useRtcSettings } = await import('/@/store/app/rtcSettings')
      const controller = new AbortController()
      const listing = useRtcSettings().ensureDeviceIds(controller.signal)

      controller.abort()
      allow(stream)

      await expect(listing).resolves.toBeUndefined()
      expect(stop).toHaveBeenCalled()
      expect(enumerateDevices).not.toHaveBeenCalled()
    })
  })

  it('keeps the chosen microphone while it is unplugged', async () => {
    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { selectAvailableAudioInput, audioInputDeviceId } = useRtcSettings()
    const builtIn = {
      kind: 'audioinput',
      deviceId: 'built-in',
      label: 'Built-in'
    } as MediaDeviceInfo
    audioInputDeviceId.value = 'headset'

    selectAvailableAudioInput([builtIn])
    expect(audioInputDeviceId.value).toBe('headset')

    audioInputDeviceId.value = ''
    selectAvailableAudioInput([builtIn])
    expect(audioInputDeviceId.value).toBe('built-in')
  })
})
