import { ref } from 'vue'

import {
  AudioPresets,
  LocalAudioTrack,
  Track,
  TrackEvent
} from 'livekit-client'

import type * as NoiseSuppressorNodes from '/@/lib/webrtc/noiseSuppressorNodes'
import { waitAtMost } from '/@/lib/basic/timer'
import { checkAudioWorkletSupport } from '/@/lib/dom/browser'
import { createMicrophoneContext, resumeOnGesture } from '/@/lib/qall/audio'
import { isDeviceDenied, isDeviceMissing } from '/@/lib/qall/deviceError'
import type { NoiseSuppressionType } from '/@/lib/webrtc/noiseSuppression'
import { RNNOISE_SAMPLE_RATE } from '/@/lib/webrtc/noiseSuppression'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import {
  isEnded,
  isPublished,
  publishTrack,
  withdrawTrack
} from './localTracks'

const { addErrorToast, addInfoToast } = useToastStore()
const rtcSettings = useRtcSettings()

const publishOptions = {
  audioPreset: AudioPresets.speech,
  forceStereo: true,
  red: false,
  dtx: false
}

export type MicrophoneSettings = Readonly<{
  deviceId: string
  noiseSuppression: NoiseSuppressionType
  noiseGateThreshold: number
}>

export const readMicrophoneSettings = (): MicrophoneSettings => ({
  deviceId: rtcSettings.audioInputDeviceId.value,
  noiseSuppression: rtcSettings.noiseSuppression.value,
  noiseGateThreshold: rtcSettings.noiseGateThreshold.value
})

/** 選んだマイクがなければ既定のマイクを取る。要らなくなっていたら取り直さない */
const getMicrophoneStream = async (
  deviceId: string,
  browserSuppression: boolean,
  isWanted: () => boolean
) => {
  const constraints = (exactId: string): MediaTrackConstraints => ({
    ...(exactId ? { deviceId: { exact: exactId } } : {}),
    autoGainControl: true,
    echoCancellation: true,
    noiseSuppression: browserSuppression
  })

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: constraints(deviceId)
    })
    return { stream, usedFallback: false }
  } catch (e) {
    if (!deviceId || !isDeviceMissing(e) || !isWanted()) throw e
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: constraints('')
  })
  return { stream, usedFallback: true }
}

type ProcessorNodes = typeof NoiseSuppressorNodes

const PROCESSING_LOAD_TIMEOUT_MS = 5000

/** 読み込めないか、時間がかかりすぎたら、加工なしでマイクを使えるようundefined */
const loadProcessing = async (
  create: (nodes: ProcessorNodes) => Promise<AudioWorkletNode>
) => {
  try {
    return await waitAtMost(
      import('/@/lib/webrtc/noiseSuppressorNodes').then(create),
      PROCESSING_LOAD_TIMEOUT_MS
    )
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to load the microphone processing', e)
    return undefined
  }
}

/**
 * 1つのマイク。取ってから止めるまでの資源を、公開する前も後もここだけで持つ。
 * 止めた後に取れたマイクは、その場で止める
 */
export class Microphone {
  /** 加工を通した、送るトラック */
  track?: LocalAudioTrack
  isStopped = false
  private context?: AudioContext
  private stopResuming?: () => void
  /** 加工の入口。つなぎ替えたマイクもここにつなぐ */
  private input?: AudioNode
  private stream?: MediaStream
  private source?: MediaStreamAudioSourceNode
  private usesBrowserSuppression = false
  /** マイクを取り始めた順の番号 */
  private lastAttempt = 0
  private connectedAttempt = 0
  private handleUnplugged?: () => void
  private readonly muted = ref(false)
  private readonly settings: MicrophoneSettings

  constructor(settings: MicrophoneSettings) {
    this.settings = settings
  }

  get isMuted() {
    return this.muted.value
  }

  /** 使っているマイクが外れたまま、代わりがないか */
  get isUnplugged() {
    return (
      this.stream
        ?.getAudioTracks()
        .every(track => track.readyState === 'ended') ?? false
    )
  }

  /**
   * マイクを取り、加工を通したトラックを用意する。途中で止められたらundefined
   */
  async open() {
    const { noiseSuppression: suppressor, noiseGateThreshold } = this.settings
    const usesSuppressor = suppressor === 'rnnoise' || suppressor === 'speex'
    const usesNoiseGate = noiseGateThreshold > -100
    const canProcess = checkAudioWorkletSupport()

    const context = createMicrophoneContext(
      suppressor === 'rnnoise' ? RNNOISE_SAMPLE_RATE : undefined
    )
    this.context = context
    const [suppressorNode, noiseGateNode] = await Promise.all([
      canProcess && usesSuppressor
        ? loadProcessing(nodes =>
            suppressor === 'rnnoise'
              ? nodes.createRnnoiseNode(context)
              : nodes.createSpeexNode(context)
          )
        : undefined,
      canProcess && usesNoiseGate
        ? loadProcessing(nodes =>
            nodes.createNoiseGateNode(context, noiseGateThreshold)
          )
        : undefined
    ])
    if (this.isStopped) return undefined

    const destination = context.createMediaStreamDestination()
    let input: AudioNode = destination
    for (const node of [noiseGateNode, suppressorNode]) {
      if (!node) continue
      node.connect(input)
      input = node
    }

    // 読み込めなかったら、マイクを取るときにブラウザのノイズ抑制を頼む
    this.usesBrowserSuppression =
      suppressor === 'browser' || (usesSuppressor && !suppressorNode)
    const connected = await this.connect(context, input)
    if (!connected) return undefined
    // 参加に時間がかかるとマイクを使い始めるまで、電話などで止められると操作するまで、止まったままのブラウザがある
    this.stopResuming = resumeOnGesture(context)

    const audioTrack = destination.stream.getAudioTracks()[0]
    if (!audioTrack) throw new Error('Failed to get audio track')
    // 再接続でLiveKitがマイクを取り直すと加工を通らなくなるので、自前のトラックとして渡す
    const track = new LocalAudioTrack(audioTrack, undefined, true)
    track.source = Track.Source.Microphone
    // LiveKitがミュートすることもあるので、操作の結果ではなくトラックに合わせる
    const updateMuted = () => {
      this.muted.value = track.isMuted
    }
    track.on(TrackEvent.Muted, updateMuted).on(TrackEvent.Unmuted, updateMuted)
    this.track = track
    return {
      track,
      usedFallback: connected.usedFallback,
      suppressorFailed: canProcess && usesSuppressor && !suppressorNode,
      noiseGateFailed: canProcess && usesNoiseGate && !noiseGateNode
    }
  }

  /**
   * マイクを取って加工につなぎ、前のマイクは止める。
   * 待つ間に止められるか取り消されるか、後から取り始めたマイクに任せたらundefined
   */
  private async connect(
    context: AudioContext,
    input: AudioNode,
    isCancelled: () => boolean = () => false
  ) {
    const attempt = ++this.lastAttempt
    const isWanted = () =>
      !this.isStopped && !isCancelled() && attempt > this.connectedAttempt
    let stream: MediaStream | undefined
    const discard = () => stream?.getTracks().forEach(track => track.stop())
    try {
      const acquired = await getMicrophoneStream(
        this.settings.deviceId,
        this.usesBrowserSuppression,
        isWanted
      )
      stream = acquired.stream
      if (!isWanted()) {
        discard()
        return undefined
      }
      const source = context.createMediaStreamSource(stream)
      source.connect(input)
      this.releaseSource()
      this.connectedAttempt = attempt
      this.input = input
      this.stream = stream
      this.source = source
      this.watchSource()
      return { usedFallback: acquired.usedFallback }
    } catch (e) {
      discard()
      if (attempt < this.lastAttempt) return undefined
      throw e
    }
  }

  /**
   * 外れたマイクの代わりに、別のマイクを同じ加工につなぐ。重なったら、最後に始めたものを優先する。
   * 止められたか取り消されたか、ほかのつなぎ直しに任せたらundefined
   */
  async reconnect(isCancelled: () => boolean = () => false) {
    const { context, input, stream } = this
    if (this.isStopped || !context || !input) return undefined
    try {
      return await this.connect(context, input, isCancelled)
    } catch (e) {
      if (this.isStopped || this.stream !== stream) return undefined
      throw e
    }
  }

  /** マイクが外れたら呼ぶ。つなぎ替えたマイクも見る。すでに外れていたら、すぐに呼ぶ */
  onUnplugged(handler: () => void) {
    this.handleUnplugged = handler
    this.watchSource()
  }

  private watchSource() {
    const { stream } = this
    const track = stream?.getAudioTracks()[0]
    if (!track || !this.handleUnplugged) return
    const notify = () => {
      if (this.stream === stream) this.handleUnplugged?.()
    }
    if (track.readyState === 'ended') notify()
    else track.addEventListener('ended', notify, { once: true })
  }

  private releaseSource() {
    this.stream?.getTracks().forEach(track => track.stop())
    this.stream = undefined
    this.source?.disconnect()
    this.source = undefined
  }

  stop() {
    if (this.isStopped) return
    this.isStopped = true
    // contextを閉じて終わったトラックをLiveKitが取り直さないよう、先にトラックを止める
    this.track?.stop()
    this.releaseSource()
    this.stopResuming?.()
    this.context?.close().catch(() => undefined)
  }
}

/** 許可がないと分かれば、それを知らせる */
const toastMicrophoneError = (e: unknown, message: string) => {
  // eslint-disable-next-line no-console
  console.error('[Qall] failed to use the microphone', e)
  addErrorToast(
    isDeviceDenied(e)
      ? 'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      : message
  )
}

const notifyFallback = (target: CallSession) => {
  if (!target.markNotified('missingMicrophone')) return
  addInfoToast('設定されたマイクが見つからないため、既定のマイクを使用します')
}

/** 送れる音がないので、ミュートとして見せる */
const turnOff = async (microphone: Microphone) => {
  await microphone.track?.mute().catch(() => undefined)
}

const switchMicrophone = async (
  target: CallSession,
  microphone: Microphone
) => {
  // オンでも、代わりのマイクを取れるまでは音を送れないので、準備中として見せる
  const switching = microphone.isMuted
    ? undefined
    : target.start('microphone', () => undefined)
  try {
    if (await microphone.reconnect()) {
      addInfoToast('マイクが外れたため、使えるマイクにつなぎ直しました')
    }
  } catch (e) {
    toastMicrophoneError(
      e,
      'マイクが使えなくなりました。マイクを確認してください'
    )
    await turnOff(microphone)
  } finally {
    switching?.finish()
  }
}

export const startMicrophone = async (target: CallSession) => {
  const { localParticipant } = target.room
  if (!localParticipant.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return
  }
  const microphone = new Microphone(target.microphoneSettings)
  const { isCancelled, finish } = target.start('microphone', () => {
    microphone.stop()
    target.audioOutput.settleMicrophone()
  })
  try {
    const opened = await microphone.open()
    if (!opened) return
    target.audioOutput.settleMicrophone()

    await publishTrack(target.room, opened.track, publishOptions)
    if (microphone.isStopped) {
      await withdrawTrack(localParticipant, opened.track)
      return
    }
    target.adoptMicrophone(microphone)
    if (opened.suppressorFailed && target.markNotified('suppressorFailed')) {
      addInfoToast(
        'ノイズ抑制を使えなかったため、ブラウザのノイズ抑制を使います'
      )
    }
    if (opened.noiseGateFailed && target.markNotified('noiseGateFailed')) {
      addInfoToast(
        'ノイズゲートを読み込めなかったため、ノイズゲートなしでマイクを使います'
      )
    }
    // 使わなかった代わりのマイクは知らせない
    if (opened.usedFallback) notifyFallback(target)
    microphone.onUnplugged(() => void switchMicrophone(target, microphone))
  } catch (e) {
    microphone.stop()
    if (isCancelled()) return
    toastMicrophoneError(
      e,
      isDeviceMissing(e)
        ? 'マイクが見つかりません。マイクの接続を確認してください'
        : 'マイクの共有に失敗しました'
    )
  } finally {
    finish()
  }
}

/** 発言権限がなくなったとき、通話を続けたまま、準備中のものも含めてマイクを止めて取り下げる */
export const releaseMicrophone = async (target: CallSession) => {
  const track = target.microphone?.track
  target.cancelStarts('microphone')
  target.stopMicrophone()
  if (track) await withdrawTrack(target.room.localParticipant, track)
}

/** 公開されていなければ、加工済みの同じトラックで公開し直す。公開されているか */
const ensurePublished = async (target: CallSession, microphone: Microphone) => {
  const { localParticipant } = target.room
  const { track } = microphone
  if (!track || isEnded(track)) return false
  if (isPublished(localParticipant, track)) return true
  if (!localParticipant.permissions?.canPublish) return false
  try {
    await publishTrack(target.room, track, publishOptions)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to republish the microphone', e)
    return false
  }
  return !microphone.isStopped
}

/**
 * つながらないまま待つと、公開しようとしたLiveKitがトラックを止める。
 * そのマイクはもう使えないので、次の操作で取り直せるよう手放す。手放したか
 */
const forgetIfEnded = (target: CallSession, { track }: Microphone) => {
  if (!track || !isEnded(track)) return false
  target.forgetTrack(track)
  return true
}

/** 完全な再接続でマイクを公開し直せなかったら、公開し直す */
export const recoverMicrophone = async (target: CallSession) => {
  const { microphone } = target
  if (!microphone) return
  if (await ensurePublished(target, microphone)) return
  // 待つ間に、退出したかほかの操作で手放していた
  if (target.microphone !== microphone) return
  const isLost = forgetIfEnded(target, microphone)
  // 手放さなければ、ミュートを解除している操作が知らせる
  const isUnmuting = isLost && target.starting.microphone
  if (!microphone.isMuted || isUnmuting) {
    addErrorToast(
      '再接続でマイクを共有できなかったため、マイクをオフにしました'
    )
  }
  if (!isLost) await turnOff(microphone)
}

const muteMicrophone = async (target: CallSession, microphone: Microphone) => {
  try {
    await microphone.track?.mute()
  } catch (e) {
    if (target.isClosed) return
    toastMicrophoneError(e, 'マイクのミュートに失敗しました')
  }
}

/** 待つ間に取り消されたら、オフのままにする */
const unmuteMicrophone = async (
  target: CallSession,
  microphone: Microphone
) => {
  const { isCancelled, finish } = target.start('microphone', () => undefined)
  try {
    const isReady = () =>
      !!microphone.track &&
      isPublished(target.room.localParticipant, microphone.track) &&
      !microphone.isUnplugged
    // 再接続で公開が外れているか、外れたマイクの代わりがなければ、直してから戻す。待つ間にまたそうなることもある
    while (!isReady()) {
      if (!(await ensurePublished(target, microphone))) {
        if (target.microphone !== microphone) return
        forgetIfEnded(target, microphone)
        if (isCancelled()) return
        addErrorToast('マイクの共有に失敗しました')
        return
      }
      if (isCancelled()) return
      if (!microphone.isUnplugged) continue
      const connected = await microphone.reconnect(isCancelled)
      if (isCancelled()) return
      if (connected?.usedFallback) notifyFallback(target)
    }
    await microphone.track?.unmute()
  } catch (e) {
    if (isCancelled()) return
    toastMicrophoneError(e, 'マイクが使えません。マイクを確認してください')
  } finally {
    finish()
  }
}

export const toggleMicrophone = async (target: CallSession) => {
  // 止められたマイクは使えないので、オフにするなら手放すだけ、オンにするなら取り直す
  const wasOn = target.isMicOn
  const isLost = !!target.microphone && forgetIfEnded(target, target.microphone)
  if (wasOn && isLost) return
  const { microphone } = target
  // 用意している途中なら取り消す
  const wasStarting = target.starting.microphone
  if (wasStarting) target.cancelStarts('microphone')
  if (microphone && !microphone.isMuted) {
    await muteMicrophone(target, microphone)
  } else if (!wasStarting) {
    await (microphone
      ? unmuteMicrophone(target, microphone)
      : startMicrophone(target))
  }
}
