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
import { resumeOnGesture } from '/@/lib/qall/audio'
import { isDeviceDenied, isDeviceMissing } from '/@/lib/qall/deviceError'
import type { NoiseSuppressionType } from '/@/lib/webrtc/noiseSuppression'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import { isEnded, isPublished, withdrawTrack } from './localTracks'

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

    const context = new AudioContext()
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
   * 待つ間に止められるか、先につなぎ替えられていたらundefined
   */
  private async connect(context: AudioContext, input: AudioNode) {
    const previous = this.stream
    const isWanted = () => !this.isStopped && this.stream === previous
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
      this.input = input
      this.stream = stream
      this.source = source
      this.watchSource()
      return { usedFallback: acquired.usedFallback }
    } catch (e) {
      discard()
      throw e
    }
  }

  /**
   * 外れたマイクの代わりに、別のマイクを同じ加工につなぐ。
   * 止められたか、先につなぎ替えられていたらundefined
   */
  async reconnect() {
    const { context, input, stream } = this
    if (this.isStopped || !context || !input) return undefined
    try {
      return await this.connect(context, input)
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

/**
 * @returns 公開できたか
 */
export const startMicrophone = async (
  target: CallSession,
  { startMuted = false }: { startMuted?: boolean } = {}
): Promise<boolean> => {
  const { localParticipant } = target.room
  if (!localParticipant.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return false
  }
  const microphone = new Microphone(target.microphoneSettings)
  const { isCancelled, finish } = target.start('microphone', () => {
    microphone.stop()
    target.audioOutput.settleMicrophone()
  })
  // 発言権限がなくなったか、別の開始が先に公開していたら、公開しない
  const canPublish = () =>
    !microphone.isStopped &&
    !!localParticipant.permissions?.canPublish &&
    !target.microphone
  const canStart = () =>
    canPublish() &&
    !localParticipant.getTrackPublication(Track.Source.Microphone)
  try {
    if (!canStart()) return false
    const opened = await microphone.open()
    if (!opened) return false
    target.audioOutput.settleMicrophone()

    if (startMuted) await opened.track.mute()
    if (!canStart()) {
      microphone.stop()
      return false
    }
    await localParticipant.publishTrack(opened.track, publishOptions)
    if (!canPublish()) {
      microphone.stop()
      await withdrawTrack(localParticipant, opened.track)
      return false
    }
    target.adoptMicrophone(microphone)
    if (opened.suppressorFailed && target.markNotified('suppressorFailed')) {
      addInfoToast(
        'ノイズ抑制を読み込めなかったため、ブラウザのノイズ抑制を使います'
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
    return true
  } catch (e) {
    microphone.stop()
    if (isCancelled()) return false
    toastMicrophoneError(
      e,
      isDeviceMissing(e)
        ? 'マイクが見つかりません。マイクの接続を確認してください'
        : 'マイクの共有に失敗しました'
    )
    return false
  } finally {
    finish()
  }
}

/** 発言権限がなくなったとき、通話を続けたままマイクを止めて取り下げる */
export const releaseMicrophone = async (target: CallSession) => {
  const track = target.microphone?.track
  target.stopMicrophone()
  if (track) await withdrawTrack(target.room.localParticipant, track)
}

/** 公開されていなければ、加工済みの同じトラックで公開し直す。公開されているか */
const ensurePublished = async (target: CallSession, microphone: Microphone) => {
  const { localParticipant } = target.room
  const { track } = microphone
  if (!track || microphone.isStopped) return false
  if (isPublished(localParticipant, track)) return true
  if (!localParticipant.permissions?.canPublish) return false
  try {
    await localParticipant.publishTrack(track, publishOptions)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to republish the microphone', e)
    return false
  }
  return !microphone.isStopped
}

/** 完全な再接続でマイクを公開し直せなかったら、公開し直す */
export const recoverMicrophone = async (target: CallSession) => {
  const { microphone } = target
  if (!microphone?.track) return
  // つながらない時間が長いと、公開し直そうとしたLiveKitがトラックを止めている
  const isLost = isEnded(microphone.track)
  if (!isLost && (await ensurePublished(target, microphone))) return
  if (microphone.isStopped && !isLost) return
  if (!microphone.isMuted) {
    addErrorToast(
      '再接続でマイクを共有できなかったため、マイクをオフにしました'
    )
  }
  if (isLost) target.forgetTrack(microphone.track)
  else await turnOff(microphone)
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
    // 外れたマイクの代わりがなかったときは、つなぎ直してから戻す
    if (microphone.isUnplugged) {
      const connected = await microphone.reconnect()
      if (isCancelled()) return
      if (connected?.usedFallback) notifyFallback(target)
    }
    // 再接続で公開し直せなかったときは、公開し直してから戻す
    if (!(await ensurePublished(target, microphone))) {
      if (isCancelled() || microphone.isStopped) return
      addErrorToast('マイクの共有に失敗しました')
      return
    }
    if (isCancelled()) return
    await microphone.track?.unmute()
  } catch (e) {
    if (isCancelled()) return
    toastMicrophoneError(e, 'マイクが使えません。マイクを確認してください')
  } finally {
    finish()
  }
}

export const toggleMicrophone = async (target: CallSession) => {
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
