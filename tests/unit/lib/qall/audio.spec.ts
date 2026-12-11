import { masterVolumeToGain, setAudioContextSinkId } from '/@/lib/qall/audio'

describe('masterVolumeToGain', () => {
  it('maps the displayed percentage to the gain', () => {
    expect(masterVolumeToGain(0.5)).toBe(1)
    expect(masterVolumeToGain(1)).toBe(2)
    expect(masterVolumeToGain(0)).toBe(0)
  })

  it('does not return a negative gain', () => {
    expect(masterVolumeToGain(-1)).toBe(0)
  })
})

describe('setAudioContextSinkId', () => {
  const contextWith = (
    setSinkId?: (id: string) => Promise<void>,
    state: AudioContextState = 'running'
  ) => ({ setSinkId, state }) as unknown as AudioContext

  it('applies the device', async () => {
    const setSinkId = vi.fn(() => Promise.resolve())
    expect(await setAudioContextSinkId(contextWith(setSinkId), 'speaker')).toBe(
      'applied'
    )
    expect(setSinkId).toHaveBeenCalledWith('speaker')
  })

  it('reports browsers without setSinkId as unsupported', async () => {
    expect(await setAudioContextSinkId(contextWith(), 'speaker')).toBe(
      'unsupported'
    )
  })

  it('reports a missing device as failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const setSinkId = () =>
      Promise.reject(new DOMException('', 'NotFoundError'))
    expect(await setAudioContextSinkId(contextWith(setSinkId), 'gone')).toBe(
      'failed'
    )
  })
})
