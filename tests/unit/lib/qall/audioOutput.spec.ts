import type * as QallAudio from '/@/lib/qall/audio'
import {
  type AudioPlayer,
  type SinkIdResult,
  applySinkId
} from '/@/lib/qall/audio'
import { AudioOutput } from '/@/lib/qall/audioOutput'

vi.mock('/@/lib/qall/audio', async importOriginal => ({
  ...(await importOriginal<typeof QallAudio>()),
  applySinkId: vi.fn()
}))

const settle = () => new Promise(r => setTimeout(r, 0))
describe('AudioOutput', () => {
  let chosen = ''
  /** マイクを許可するまで使えないスピーカーは、ここに入れるまで失敗する */
  const usable = new Set<string>()
  /** 実際の出力先 */
  const sinks = new Map<AudioPlayer, string>()
  const createContext = (): AudioContext => {
    const context = {
      get sinkId() {
        return sinks.get(context) ?? ''
      },
      setSinkId: () => undefined
    } as unknown as AudioContext
    return context
  }
  const onProblem = vi.fn()
  /** つながっているスピーカー。空なら、まだ一覧を見られない */
  let connected: string[] = []
  const mediaDevices = Object.assign(new EventTarget(), {
    enumerateDevices: async () =>
      connected.map(deviceId => ({ kind: 'audiooutput', deviceId }))
  })
  const connect = (...deviceIds: string[]) => {
    connected.forEach(id => usable.delete(id))
    connected = deviceIds
    deviceIds.forEach(id => usable.add(id))
    mediaDevices.dispatchEvent(new Event('devicechange'))
  }

  beforeAll(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: mediaDevices
    })
  })

  const setUp = (deviceId: string) => {
    chosen = deviceId
    const output = new AudioOutput(() => chosen, onProblem)
    onTestFinished(() => output.close())
    const start = () => {
      const context = createContext()
      const playedOn: (string | undefined)[] = []
      output.start(context, () => playedOn.push(sinks.get(context)))
      return { context, playedOn, sink: () => sinks.get(context) }
    }
    return { output, start }
  }

  beforeEach(() => {
    connected = []
    usable.clear()
    usable.add('')
    sinks.clear()
    onProblem.mockClear()
    vi.mocked(applySinkId).mockImplementation(async (context, deviceId) => {
      if (!usable.has(deviceId)) return 'failed'
      sinks.set(context, deviceId)
      return 'applied'
    })
  })

  it('plays only after the speaker is decided', async () => {
    let decide: (result: SinkIdResult) => void = () => undefined
    vi.mocked(applySinkId).mockReturnValueOnce(
      new Promise(resolve => {
        decide = resolve
      })
    )
    const { start } = setUp('headset')
    const { playedOn } = start()
    await settle()
    expect(playedOn).toEqual([])

    decide('applied')
    await settle()
    expect(playedOn).toHaveLength(1)
  })

  it('plays every sound on the chosen speaker once the microphone is allowed', async () => {
    const { output, start } = setUp('headset')
    const early = start()
    await settle()
    expect(early.playedOn).toEqual([])

    usable.add('headset')
    output.settleMicrophone()
    const late = start()
    await settle()

    expect(early.playedOn).toEqual(['headset'])
    expect(late.playedOn).toEqual(['headset'])
    expect(onProblem).not.toHaveBeenCalled()
  })

  it.each(['', 'headset'])(
    'does not wait for the microphone when the speaker %j can be used',
    async deviceId => {
      usable.add(deviceId)
      const { playedOn } = setUp(deviceId).start()
      await settle()

      expect(playedOn).toEqual([deviceId])
    }
  )

  it('falls back to the default speaker when the microphone is not allowed, and tells it once', async () => {
    const { output, start } = setUp('headset')
    const sounds = [start(), start()]
    output.settleMicrophone()
    await settle()

    expect(sounds.map(s => s.playedOn)).toEqual([[''], ['']])
    expect(onProblem).toHaveBeenCalledExactlyOnceWith('fallback')
  })

  it('goes on from the current speaker and tells the user when the default one cannot be used', async () => {
    usable.add('headset')
    const { output, start } = setUp('headset')
    output.settleMicrophone()
    const { playedOn, sink } = start()
    await settle()

    usable.delete('')
    chosen = ''
    output.update()
    await settle()

    expect(onProblem).toHaveBeenCalledExactlyOnceWith('failed')
    expect(sink()).toBe('headset')
    expect(playedOn).toEqual(['headset'])
  })

  it('does not start a sound while no speaker can be used, and starts it when one can', async () => {
    usable.clear()
    const { output, start } = setUp('headset')
    output.settleMicrophone()
    const { playedOn } = start()
    await settle()
    expect(playedOn).toEqual([])
    expect(onProblem).toHaveBeenCalledExactlyOnceWith('failed')

    connect('headset')
    await settle()
    expect(playedOn).toEqual(['headset'])
  })

  it('tells the same problem again after another speaker is chosen', async () => {
    const { output, start } = setUp('')
    output.settleMicrophone()
    start()
    for (const deviceId of ['headset', 'monitor']) {
      chosen = deviceId
      output.update()
      output.update()
      await settle()
    }

    expect(onProblem.mock.calls).toEqual([['fallback'], ['fallback']])
  })

  it('returns to the chosen speaker when the microphone is allowed later', async () => {
    const { output, start } = setUp('headset')
    output.settleMicrophone()
    const { playedOn, sink } = start()
    await settle()
    expect(sink()).toBe('')

    usable.add('headset')
    output.settleMicrophone()
    await settle()

    expect(sink()).toBe('headset')
    expect(playedOn).toEqual(['', 'headset'])
  })

  it('goes on from the default speaker while the chosen one is unplugged', async () => {
    const { output, start } = setUp('headset')
    connect('desk', 'headset')
    output.settleMicrophone()
    const { playedOn, sink } = start()
    await settle()
    expect(playedOn).toEqual(['headset'])

    connect('desk')
    await settle()
    // 抜けるとcontextが止まるので、もう一度鳴らし始める。一覧が返るまでは、抜けたと分からない
    expect(playedOn).toEqual(['headset', 'headset', ''])
    expect(onProblem).toHaveBeenCalledExactlyOnceWith('fallback')

    connect('desk', 'headset')
    await settle()
    expect(sink()).toBe('headset')
    expect(playedOn).toEqual(['headset', 'headset', '', 'headset'])

    output.close()
    connect('desk')
    await settle()
    expect(sink()).toBe('headset')
  })

  it('leaves an unplugged speaker without waiting for the microphone', async () => {
    connect('desk', 'headset')
    const { start } = setUp('headset')
    const { playedOn } = start()
    await settle()
    expect(playedOn).toEqual(['headset'])

    connect('desk')
    await settle()

    expect(playedOn.at(-1)).toBe('')
    expect(onProblem).toHaveBeenCalledExactlyOnceWith('fallback')
  })

  it('keeps playing where the speaker cannot be changed', async () => {
    const { output } = setUp('headset')
    const context = {} as AudioContext
    const play = vi.fn(() => output.isDecided(context))
    output.start(context, play)
    await settle()
    expect(play).toHaveBeenCalledOnce()

    output.settleMicrophone()
    expect(output.isDecided(context)).toBe(true)
    await settle()

    expect(output.isDecided(context)).toBe(true)
    expect(onProblem).not.toHaveBeenCalled()
  })

  it('does not wait for the list of devices to play a new voice', async () => {
    // 前面にないあいだ、一覧を返さないブラウザがある
    const list = vi
      .spyOn(mediaDevices, 'enumerateDevices')
      .mockReturnValue(new Promise(() => undefined))
    onTestFinished(() => list.mockRestore())
    usable.add('headset')
    const { output, start } = setUp('headset')
    output.settleMicrophone()
    const { playedOn } = start()
    await settle()

    expect(playedOn).toEqual(['headset'])
  })

  describe('while the list of devices does not come back', () => {
    beforeEach(() => {
      const listing = vi
        .spyOn(mediaDevices, 'enumerateDevices')
        .mockReturnValue(new Promise(() => undefined))
      return () => listing.mockRestore()
    })
    /** 次の変更は、返り値を呼ぶまで終わらない */
    const holdNextChange = (result: SinkIdResult) => {
      let finish = (): void => undefined
      vi.mocked(applySinkId).mockImplementationOnce(
        async (context, deviceId) => {
          await new Promise<void>(resolve => {
            finish = resolve
          })
          if (result === 'applied') sinks.set(context, deviceId)
          return result
        }
      )
      return () => finish()
    }

    it('plays again when the used speaker is plugged back', async () => {
      usable.add('headset')
      const { output, start } = setUp('headset')
      output.settleMicrophone()
      const { playedOn } = start()
      await settle()

      // 抜けるとcontextが止まるが、一覧が返らず気づけない
      mediaDevices.dispatchEvent(new Event('devicechange'))
      await settle()
      mediaDevices.dispatchEvent(new Event('devicechange'))
      await settle()

      expect(playedOn).toEqual(['headset', 'headset', 'headset'])
    })

    it('plays on the speaker applied after the microphone was allowed', async () => {
      const finish = holdNextChange('applied')
      const { output, start } = setUp('headset')
      const { context, playedOn } = start()
      await settle()
      output.settleMicrophone()
      await settle()
      expect(playedOn).toEqual([])

      finish()
      await settle()
      expect(playedOn).toEqual(['headset'])
      expect(output.isDecided(context)).toBe(true)
    })

    it('falls back when the list shows later that the applied speaker is lost', async () => {
      let list: (devices: MediaDeviceInfo[]) => void = () => undefined
      vi.mocked(mediaDevices.enumerateDevices).mockReturnValue(
        new Promise(resolve => {
          list = resolve
        })
      )
      const finish = holdNextChange('applied')
      const { output, start } = setUp('headset')
      const { playedOn, sink } = start()
      await settle()
      output.settleMicrophone()
      finish()
      await settle()

      list([{ kind: 'audiooutput', deviceId: 'desk' } as MediaDeviceInfo])
      await settle()
      expect(sink()).toBe('')
      expect(playedOn).toEqual(['headset', ''])
      expect(onProblem).toHaveBeenCalledExactlyOnceWith('fallback')
    })

    it('goes on with the speaker chosen again before the change to another one failed', async () => {
      const { output, start } = setUp('headset')
      usable.add('headset')
      output.settleMicrophone()
      const { context } = start()
      await settle()
      expect(output.isDecided(context)).toBe(true)

      const finish = holdNextChange('failed')
      chosen = 'monitor'
      output.update()
      await settle()
      chosen = 'headset'
      output.update()
      await settle()
      expect(output.isDecided(context)).toBe(false)

      finish()
      await settle()
      expect(output.isDecided(context)).toBe(true)
    })
  })

  it('moves to another speaker without waiting for the list of devices', async () => {
    const { output, start } = setUp('headset')
    connect('desk', 'headset')
    output.settleMicrophone()
    const { playedOn, sink } = start()
    await settle()

    let list: (devices: MediaDeviceInfo[]) => void = () => undefined
    const listing = vi
      .spyOn(mediaDevices, 'enumerateDevices')
      .mockReturnValueOnce(
        new Promise(resolve => {
          list = resolve
        })
      )
    onTestFinished(() => listing.mockRestore())
    output.update()
    await settle()
    chosen = ''
    output.update()
    await settle()
    expect(sink()).toBe('')
    const played = [...playedOn]
    expect(played.at(-1)).toBe('')

    // 後から届いた、前のスピーカーの一覧では決め直さない
    list([{ kind: 'audiooutput', deviceId: 'headset' } as MediaDeviceInfo])
    await settle()
    expect(sink()).toBe('')
    expect(playedOn).toEqual(played)
    expect(onProblem).not.toHaveBeenCalled()
  })

  it('changes the speaker of a sound one at a time, up to the last choice', async () => {
    const { output, start } = setUp('')
    for (const id of ['headset', 'monitor', 'desk']) usable.add(id)
    const { playedOn, sink } = start()
    await settle()

    const applied: string[] = []
    let finish = (): void => undefined
    vi.mocked(applySinkId).mockImplementation(async (context, deviceId) => {
      applied.push(deviceId)
      await new Promise<void>(resolve => {
        finish = resolve
      })
      sinks.set(context, deviceId)
      return 'applied'
    })
    for (const id of ['headset', 'monitor', 'desk']) {
      chosen = id
      output.update()
      await settle()
    }
    expect(applied).toEqual(['headset'])

    finish()
    await settle()
    expect(applied).toEqual(['headset', 'desk'])
    finish()
    await settle()
    expect(sink()).toBe('desk')
    expect(playedOn).toEqual(['', 'desk'])
  })

  it('plays a voice that starts while the chosen speaker is unplugged', async () => {
    const { output, start } = setUp('headset')
    connect('desk', 'headset')
    output.settleMicrophone()
    connect('desk')
    const { playedOn } = start()
    await settle()

    expect(playedOn).toEqual([''])
  })

  it('does not report the speaker of an attempt made before the microphone was allowed', async () => {
    let decide: (result: SinkIdResult) => void = () => undefined
    vi.mocked(applySinkId).mockReturnValueOnce(
      new Promise(resolve => {
        decide = resolve
      })
    )
    const { output, start } = setUp('headset')
    const { playedOn } = start()
    await settle()

    usable.add('headset')
    output.settleMicrophone()
    decide('failed')
    await settle()

    expect(playedOn).toEqual(['headset'])
    expect(onProblem).not.toHaveBeenCalled()
  })

  it('follows the setting while waiting and while playing', async () => {
    const { output, start } = setUp('headset')
    const { playedOn, sink } = start()
    await settle()
    expect(playedOn).toEqual([])

    chosen = ''
    output.update()
    await settle()
    expect(playedOn).toEqual([''])

    usable.add('monitor')
    chosen = 'monitor'
    output.update()
    await settle()
    expect(sink()).toBe('monitor')
    expect(playedOn).toEqual(['', 'monitor'])
  })

  it.each([
    ['removed', (output: AudioOutput, c: AudioContext) => output.remove(c)],
    ['closed', (output: AudioOutput) => output.close()]
  ])('does not play after it is %s', async (_, end) => {
    const { output, start } = setUp('headset')
    const { context, playedOn } = start()
    await settle()

    end(output, context)
    output.settleMicrophone()
    await settle()

    expect(playedOn).toEqual([])
    expect(onProblem).not.toHaveBeenCalled()
  })
})
