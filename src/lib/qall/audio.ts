export const masterVolumeToGain = (masterVolume: number) =>
  Math.max(0, masterVolume) * 2

/** 音を出すもの。Web Audioを使えないときは、要素からそのまま鳴らす */
export type AudioPlayer = AudioContext | HTMLMediaElement

type WithSinkId = {
  sinkId?: string
  setSinkId?: (sinkId: string) => Promise<void>
}

const isElement = (player: AudioPlayer) => player instanceof HTMLMediaElement

/** 変えられなければ、いつも既定のスピーカーから鳴る */
export const canChangeSpeaker = (player: AudioPlayer) =>
  typeof (player as WithSinkId).setSinkId === 'function'

/** 受信した音声を鳴らすcontext。作れなければundefinedで、audio要素からそのまま鳴らす */
export const createPlaybackContext = () => {
  try {
    return new AudioContext()
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] Web Audio is not available', e)
    return undefined
  }
}

/**
 * マイクを加工するcontext。sampleRateの指定があり、それで使えるなら、そのレートで作る。
 * Firefoxは、端末のレートと違うcontextにマイクをつなげない
 */
export const createMicrophoneContext = (sampleRate?: number) => {
  const context = new AudioContext()
  if (!sampleRate || context.sampleRate === sampleRate) return context
  let resampling: AudioContext | undefined
  try {
    resampling = new AudioContext({ sampleRate })
    // つなげなければ例外になる
    const { stream } = context.createMediaStreamDestination()
    resampling.createMediaStreamSource(stream)
    context.close().catch(() => undefined)
    return resampling
  } catch {
    resampling?.close().catch(() => undefined)
    return context
  }
}

/** 通話の音を鳴らすスピーカーを選べるか。受信した音声を鳴らすもので決まる */
export const isSpeakerSelectable = () =>
  canChangeSpeaker(
    typeof AudioContext === 'undefined'
      ? HTMLMediaElement.prototype
      : AudioContext.prototype
  )

export type SinkIdResult = 'applied' | 'unsupported' | 'failed'

/** 出力先がこのスピーカーになっているか */
export const isUsing = (player: AudioPlayer, deviceId: string) =>
  ((player as WithSinkId).sinkId ?? '') === deviceId

export const applySinkId = async (
  player: AudioPlayer,
  deviceId: string
): Promise<SinkIdResult> => {
  const target = player as WithSinkId
  if (typeof target.setSinkId !== 'function') return 'unsupported'
  if (!isElement(player) && player.state === 'closed') return 'unsupported'
  if (isUsing(player, deviceId)) return 'applied'
  try {
    await target.setSinkId(deviceId)
    return 'applied'
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to set the audio output device', e)
    return 'failed'
  }
}

/**
 * 使っているスピーカーが外れたか。許可する前などでIDが分からなければ、外れたとは言わない。
 * 前面にないと一覧を返さないブラウザがあるので、まだ使っていなければ一覧を待たない
 */
export const hasLostSpeaker = async (player: AudioPlayer, deviceId: string) => {
  if (deviceId === '' || !isUsing(player, deviceId)) return false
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

/** 操作のたびに呼ぶ。返り値で、呼ぶのをやめる */
export const onGesture = (handler: () => void) => {
  gestures.forEach(type => document.addEventListener(type, handler))
  return () =>
    gestures.forEach(type => document.removeEventListener(type, handler))
}

export const resumePlayer = (player: AudioPlayer) => {
  const resuming = isElement(player) ? player.play() : player.resume()
  resuming.catch(() => undefined)
}

const isStopped = (player: AudioPlayer) =>
  isElement(player)
    ? player.paused
    : player.state !== 'running' && player.state !== 'closed'

/**
 * 操作がないと音を鳴らせないブラウザのために、止まっていれば操作のたびに動かす
 *
 * @returns 動かすのをやめる関数
 */
export const resumeOnGesture = (player: AudioPlayer) => {
  const resume = () => {
    if (isStopped(player)) resumePlayer(player)
  }
  resume()
  return onGesture(resume)
}
