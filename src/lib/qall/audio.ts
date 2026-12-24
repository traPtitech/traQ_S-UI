export const masterVolumeToGain = (masterVolume: number) =>
  Math.max(0, masterVolume) * 2

type AudioContextWithSinkId = AudioContext & {
  sinkId?: string
  setSinkId?: (sinkId: string) => Promise<void>
}

export type SinkIdResult = 'applied' | 'unsupported' | 'failed'

const getSinkId = (context: AudioContext) =>
  (context as AudioContextWithSinkId).sinkId ?? ''

export const setAudioContextSinkId = async (
  context: AudioContext,
  deviceId: string
): Promise<SinkIdResult> => {
  const ctx = context as AudioContextWithSinkId
  if (typeof ctx.setSinkId !== 'function') return 'unsupported'
  if (ctx.state === 'closed') return 'unsupported'
  if (deviceId === getSinkId(ctx)) return 'applied'
  try {
    await ctx.setSinkId(deviceId)
    return 'applied'
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to set the audio output device', e)
    return 'failed'
  }
}

/**
 * contextが使っているスピーカーが外れたか。許可する前などでIDが分からなければ、外れたとは言わない。
 * 前面にないと一覧を返さないブラウザがあるので、まだ使っていなければ一覧を待たない
 */
export const hasLostSpeaker = async (
  context: AudioContext,
  deviceId: string
) => {
  if (deviceId === '' || deviceId !== getSinkId(context)) return false
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const ids = devices
      .filter(d => d.kind === 'audiooutput' && d.deviceId !== '')
      .map(d => d.deviceId)
    return ids.length > 0 && !ids.includes(deviceId)
  } catch {
    return false
  }
}

/** ブラウザが操作とみなすイベント。指ではpointerdownを操作とみなさない */
const gestures = ['mousedown', 'pointerup', 'touchend', 'keydown'] as const

/**
 * 操作がないと音を鳴らせないブラウザのために、操作のたびに止まっているcontextを動かす
 *
 * @returns 動かすのをやめる関数
 */
export const resumeOnGesture = (context: AudioContext) => {
  const resume = () => {
    if (context.state === 'running' || context.state === 'closed') return
    context.resume().catch(() => undefined)
  }
  resume()
  gestures.forEach(type => document.addEventListener(type, resume))
  return () =>
    gestures.forEach(type => document.removeEventListener(type, resume))
}
