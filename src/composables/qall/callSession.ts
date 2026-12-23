import { reactive, shallowReactive } from 'vue'

import type { VirtualBackgroundProcessor } from '@shiguredo/virtual-background'
import type { LocalAudioTrack, LocalTrack, Room } from 'livekit-client'
import { TrackEvent } from 'livekit-client'

import type AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import type ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'

export type CameraProcessor = {
  processor: VirtualBackgroundProcessor
  track: MediaStreamVideoTrack
  backgroundImageSrc?: MediaStream
  disposeBackground?: () => void
}

export type VideoKind = 'camera' | 'screenShare'
type StartKind = VideoKind | 'microphone'

export type DeviceProblem =
  'missingMicrophone' | 'speakerFallback' | 'speakerFailed' | 'suppressorFailed'

const noop = () => undefined

/** 終了音(約2秒)が鳴り終わらなくても、これだけ待ったら後片付けに進む */
const END_SOUND_TIMEOUT_MS = 5000

/**
 * 1回の通話で使う資源をまとめて持つ。
 * 非同期の処理は開始時のセッションだけを触り、再開したら isClosed を見て自分の資源を片付ける。
 */
export class CallSession {
  readonly room: Room
  mixer?: AudioStreamMixer
  mixerContext?: ExtendedAudioContext
  micContext?: AudioContext
  micStream?: MediaStream
  /** マイクを差し替えるときに、新しいマイクをつなぐ先 */
  micSource?: MediaStreamAudioSourceNode
  micInput?: AudioNode
  micBrowserSuppression = false
  /** 公開できたマイク。オン・オフの表示もここから決め、ほかには持たない */
  private readonly mic = shallowReactive<{
    track?: LocalAudioTrack
    isMuted: boolean
  }>({ isMuted: false })
  /** 参加し終えたか。参加の途中の切断は参加の失敗として扱う */
  joined = false
  /**
   * 公開できたカメラと画面共有。再接続でSIDが変わっても引けるよう、トラックそのものをキーにする。
   * 公開し直せなかったものも止めるまで持ち、表示と停止はここも見る
   */
  readonly cameraProcessors = shallowReactive(
    new Map<LocalTrack, CameraProcessor>()
  )
  /** 画面共有の映像トラックから、同じ共有の音声トラックを引く */
  readonly screenShares = shallowReactive(
    new Map<LocalTrack, LocalTrack | undefined>()
  )
  readonly starting = reactive<Record<VideoKind, boolean>>({
    camera: false,
    screenShare: false
  })
  private readonly startGenerations: Record<StartKind, number> = {
    camera: 0,
    screenShare: 0,
    microphone: 0
  }
  private readonly notifiedProblems = new Set<DeviceProblem>()
  private readonly pendingCleanups = new Set<() => void>()
  private readonly pendingStarts: Record<StartKind, Set<() => void>> = {
    camera: new Set(),
    screenShare: new Set(),
    microphone: new Set()
  }
  private videoQueue: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(room: Room) {
    this.room = room
  }

  get isClosed() {
    return this.closed
  }

  /** 用意している途中のマイクの数。取り消したものは数えない。その間はボタンから重ねて用意しない */
  get preparingMicrophones() {
    return this.pendingStarts.microphone.size
  }

  get micTrack() {
    return this.mic.track
  }

  /** マイクの音を送っているか */
  get isMicOn() {
    return !!this.mic.track && !this.mic.isMuted
  }

  private setMicTrack(track: LocalAudioTrack | undefined) {
    this.mic.track = track
    if (!track) return
    // LiveKitがミュートすることもあるので、操作の結果ではなくトラックに合わせる
    const update = () => {
      if (this.mic.track === track) this.mic.isMuted = track.isMuted
    }
    track.on(TrackEvent.Muted, update).on(TrackEvent.Unmuted, update)
    update()
  }

  /**
   * 機器の問題を通話中に一度だけ知らせるため、初めてならtrueを返す
   */
  markNotified(problem: DeviceProblem) {
    if (this.notifiedProblems.has(problem)) return false
    this.notifiedProblems.add(problem)
    return true
  }

  /**
   * 取得途中の資源を退出時に止められるよう登録する。返り値で登録を外す
   */
  hold(cleanup: () => void): () => void {
    if (this.closed) {
      cleanup()
      return noop
    }
    this.pendingCleanups.add(cleanup)
    return () => {
      this.pendingCleanups.delete(cleanup)
    }
  }

  runVideoOperation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.videoQueue.then(operation)
    this.videoQueue = result.catch(noop)
    return result
  }

  /**
   * 映像の開始を始める。取得途中の資源は、停止・退出の時点でstopPendingで止める。
   * isCancelledは取り消されたかを返し、finishは開始を終えたら呼ぶ
   */
  startVideo(kind: VideoKind, stopPending: () => void) {
    this.starting[kind] = true
    const { isCancelled, finish } = this.start(kind, stopPending)
    return {
      isCancelled,
      finish: () => {
        finish()
        // 取り消した開始は、取り消した時点で表示を戻している
        if (!isCancelled()) this.starting[kind] = false
      }
    }
  }

  /** マイクの公開を始める。発言権限の変更・退出で取り消す */
  startMicrophone(stopPending: () => void) {
    return this.start('microphone', stopPending)
  }

  private start(kind: StartKind, stopPending: () => void) {
    const generation = this.startGenerations[kind]
    const release = this.hold(stopPending)
    const stopNow = () => {
      release()
      stopPending()
    }
    this.pendingStarts[kind].add(stopNow)
    return {
      isCancelled: () =>
        this.closed || generation !== this.startGenerations[kind],
      finish: () => {
        release()
        this.pendingStarts[kind].delete(stopNow)
      }
    }
  }

  cancelVideoStarts(kind: VideoKind) {
    this.cancelStarts(kind)
    this.starting[kind] = false
  }

  cancelMicrophoneStarts() {
    this.cancelStarts('microphone')
  }

  private cancelStarts(kind: StartKind) {
    this.startGenerations[kind]++
    const pending = Array.from(this.pendingStarts[kind])
    this.pendingStarts[kind].clear()
    pending.forEach(stop => stop())
  }

  stopCameraProcessor(track: LocalTrack) {
    const cameraProcessor = this.cameraProcessors.get(track)
    if (!cameraProcessor) return
    this.cameraProcessors.delete(track)
    cameraProcessor.processor.stopProcessing()
    cameraProcessor.track.stop()
    cameraProcessor.backgroundImageSrc?.getTracks().forEach(t => t.stop())
    cameraProcessor.disposeBackground?.()
  }

  /**
   * 映像トラックと、同じ共有の音声・カメラの加工を手元で止めて手放す。返り値は公開を取り下げるトラック
   */
  stopVideoTrack(track: LocalTrack): LocalTrack[] {
    const audio = this.screenShares.get(track)
    this.screenShares.delete(track)
    track.stop()
    audio?.stop()
    this.stopCameraProcessor(track)
    return audio ? [track, audio] : [track]
  }

  /**
   * 止まったトラックに結びついた資源を手放す
   */
  forgetTrack(track: LocalTrack) {
    this.screenShares.delete(track)
    this.stopCameraProcessor(track)
    if (this.micTrack === track) {
      this.setMicTrack(undefined)
      this.stopMicrophone()
    }
  }

  /**
   * 公開できたマイクの資源を引き取る。前のものがあれば止める
   */
  adoptMicrophone(microphone: {
    context: AudioContext
    stream: MediaStream
    track: LocalAudioTrack
    source: MediaStreamAudioSourceNode
    input: AudioNode
    browserSuppression: boolean
  }) {
    const previousContext = this.micContext
    const previousTrack = this.micTrack
    this.stopMicrophone()
    if (previousTrack && previousTrack !== microphone.track) {
      previousTrack.stop()
    }
    if (previousContext && previousContext !== microphone.context) {
      previousContext.close().catch(noop)
    }
    this.micContext = microphone.context
    this.micStream = microphone.stream
    this.setMicTrack(microphone.track)
    this.micSource = microphone.source
    this.micInput = microphone.input
    this.micBrowserSuppression = microphone.browserSuppression
  }

  /**
   * 外れたマイクの代わりにつないだマイクを引き取り、前のマイクを止める
   */
  replaceMicrophoneSource(
    stream: MediaStream,
    source: MediaStreamAudioSourceNode
  ) {
    this.stopMicrophone()
    this.micStream = stream
    this.micSource = source
  }

  /**
   * 持っている映像をすべて手元で止める。返り値は公開を取り下げるトラックで、取り下げは呼び出し側で行う
   */
  stopUnpublishedVideo(kind: VideoKind): LocalTrack[] {
    const tracks =
      kind === 'camera'
        ? this.cameraProcessors.keys()
        : this.screenShares.keys()
    return Array.from(tracks).flatMap(track => this.stopVideoTrack(track))
  }

  stopMicrophone() {
    this.micStream?.getTracks().forEach(track => track.stop())
    this.micStream = undefined
    this.micSource?.disconnect()
    this.micSource = undefined
  }

  /**
   * 発言権限がなくなったとき、通話を続けたままマイクを手放す
   */
  async releaseMicrophone() {
    const track = this.micTrack
    const context = this.micContext
    this.setMicTrack(undefined)
    this.micContext = undefined
    this.micInput = undefined
    this.stopMicrophone()
    // contextを閉じて終わったトラックをLiveKitが取り直さないよう、先にトラックを止める
    track?.stop()
    // 取り下げが返ってこなくても、contextは閉じる
    const closing = context?.close().catch(noop)
    if (track) {
      await this.room.localParticipant.unpublishTrack(track, true).catch(noop)
    }
    await closing
  }

  releaseLocalMedia() {
    this.stopMicrophone()
    this.stopUnpublishedVideo('camera')
    this.stopUnpublishedVideo('screenShare')
    // 再接続で公開し直せなかったマイクは、切断では止まらない
    this.micTrack?.stop()
    this.setMicTrack(undefined)
  }

  async close({ silent = false }: { silent?: boolean } = {}) {
    if (this.closed) return
    this.closed = true
    const cleanups = Array.from(this.pendingCleanups)
    this.pendingCleanups.clear()
    cleanups.forEach(cleanup => cleanup())
    this.releaseLocalMedia()

    await this.room.disconnect().catch(e => {
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to disconnect', e)
    })
    if (!silent && this.mixer) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        this.mixer.playFileSource('qall_end').catch(noop),
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, END_SOUND_TIMEOUT_MS)
        })
      ])
      clearTimeout(timer)
    }
    await this.micContext?.close().catch(noop)
    const mixerContext = this.mixerContext
    if (mixerContext) {
      setTimeout(() => {
        mixerContext.close().catch(e => {
          // eslint-disable-next-line no-console
          console.warn('[Qall] failed to close the audio context', e)
        })
      }, 2000)
    }
  }
}
