import { type SinkIdResult, setAudioContextSinkId } from '/@/lib/qall/audio'
import { AudioOutput } from '/@/lib/qall/audioOutput'

vi.mock('/@/lib/qall/audio', () => ({ setAudioContextSinkId: vi.fn() }))

const settle = () => new Promise(r => setTimeout(r, 0))
const createContext = () => ({}) as AudioContext

describe('AudioOutput', () => {
  let chosen = ''
  /** マイクを許可するまで使えないスピーカーは、ここに入れるまで失敗する */
  const usable = new Set<string>()
  /** 実際の出力先 */
  const sinks = new Map<AudioContext, string>()
  const onProblem = vi.fn()

  const setUp = (deviceId: string) => {
    chosen = deviceId
    const output = new AudioOutput(() => chosen, onProblem)
    const start = () => {
      const context = createContext()
      const playedOn: (string | undefined)[] = []
      output.start(context, () => playedOn.push(sinks.get(context)))
      return { context, playedOn, sink: () => sinks.get(context) }
    }
    return { output, start }
  }

  beforeEach(() => {
    usable.clear()
    usable.add('')
    sinks.clear()
    onProblem.mockClear()
    vi.mocked(setAudioContextSinkId).mockImplementation(
      async (context, deviceId) => {
        if (!usable.has(deviceId)) return 'failed'
        sinks.set(context, deviceId)
        return 'applied'
      }
    )
  })

  it('plays only after the speaker is decided', async () => {
    let decide: (result: SinkIdResult) => void = () => undefined
    vi.mocked(setAudioContextSinkId).mockReturnValueOnce(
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
    expect(playedOn).toHaveLength(1)
  })

  it('does not report the speaker of an attempt made before the microphone was allowed', async () => {
    let decide: (result: SinkIdResult) => void = () => undefined
    vi.mocked(setAudioContextSinkId).mockReturnValueOnce(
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
    expect(playedOn).toHaveLength(1)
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
