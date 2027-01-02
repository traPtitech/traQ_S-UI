import { IDBFactory } from 'fake-indexeddb'
import { createPinia, setActivePinia } from 'pinia'

const dbName = 'traQ_S-store/app/rtcSettings'

const writeStoredState = (version: number, state: object | undefined) =>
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

  it('is loaded in both of two tabs opened together for the first time', async () => {
    const open = async () => {
      vi.resetModules()
      setActivePinia(createPinia())
      const { useRtcSettings } = await import('/@/store/app/rtcSettings')
      return useRtcSettings()
    }

    const tabs = [await open(), await open()]

    await Promise.all(tabs.map(tab => tab.restoringPromise))
    expect(tabs.map(tab => tab.masterVolume.value)).toEqual([0.5, 0.5])
  })

  it('does not halve the default for new users', async () => {
    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, restoringPromise } = useRtcSettings()

    await restoringPromise
    expect(masterVolume.value).toBe(0.5)
  })

  it('keeps the loudness for a user who had never changed the settings', async () => {
    // 版2までの版では、設定を変えるまで何も保存していなかった
    await writeStoredState(2, undefined)

    const { useRtcSettings } = await import('/@/store/app/rtcSettings')
    const { masterVolume, restoringPromise } = useRtcSettings()

    await restoringPromise
    expect(masterVolume.value).toBe(0.25)
  })
})
