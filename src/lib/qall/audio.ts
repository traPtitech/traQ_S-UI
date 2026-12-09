export const masterVolumeToGain = (masterVolume: number) =>
  Math.max(0, masterVolume) * 2

type AudioContextWithSinkId = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>
}

export type SinkIdResult = 'applied' | 'unsupported' | 'failed'

export const setAudioContextSinkId = async (
  context: AudioContext,
  deviceId: string
): Promise<SinkIdResult> => {
  const ctx = context as AudioContextWithSinkId
  if (typeof ctx.setSinkId !== 'function') return 'unsupported'
  if (ctx.state === 'closed') return 'unsupported'
  try {
    await ctx.setSinkId(deviceId)
    return 'applied'
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to set the audio output device', e)
    return 'failed'
  }
}
