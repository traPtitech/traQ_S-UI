import { reactive, ref, shallowReactive, shallowRef } from 'vue'

import type {
  LocalTrack,
  LocalTrackPublication,
  RemoteTrackPublication,
  Room
} from 'livekit-client'

import { waitAtMost } from '/@/lib/basic/timer'
import type { AudioOutput } from '/@/lib/qall/audioOutput'
import type { ReceivedAudio } from '/@/lib/qall/receivedAudio'
import type AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'

import type { Camera } from './camera'
import type { Microphone, MicrophoneSettings } from './microphone'
import type { ScreenSharePair } from './screenShareAttributes'

export type TrackInfo = (
  | {
      isRemote: true
      trackPublication: RemoteTrackPublication
    }
  | {
      isRemote: false
      trackPublication: LocalTrackPublication | undefined
    }
) & {
  userId: string
  identity: string
}

/** 通話にいる端末。同じ人が複数の端末で参加することもある */
export type CallParticipant = {
  identity: string
  /** この端末か */
  isLocal: boolean
  canPublish: boolean
}

export type VideoKind = 'camera' | 'screenShare'
type StartKind = VideoKind | 'microphone'

type DeviceProblem =
  'missingMicrophone' | 'suppressorFailed' | 'noiseGateFailed'

const noop = () => undefined

/** 終了音(約2秒)が鳴り終わらなくても、これだけ待ったら後片付けに進む */
const END_SOUND_TIMEOUT_MS = 5000

/**
 * 1回の通話で使う資源と、通話が終わったら捨てる状態をまとめて持つ。
 * 通話だけの状態は必ずここに足す。次の通話は新しいセッションで始まるので、退出時に戻さなくてよい。
 * 非同期の処理は開始時のセッションだけを触り、再開したら isClosed を見て自分の資源を片付ける。
 */
export class CallSession {
  readonly channelId: string
  readonly room: Room
  readonly audioOutput: AudioOutput
  readonly receivedAudio: ReceivedAudio
  /** 参加したときの設定。通話中に変えても、次の通話まで使わない */
  readonly microphoneSettings: MicrophoneSettings
  mixer?: AudioStreamMixer
  mixerContext?: AudioContext
  /** 公開できたマイク。オン・オフの表示もここから決め、ほかには持たない */
  private readonly mic = shallowReactive<{ current?: Microphone }>({})
  /** 参加し終えたか。参加の途中の切断は参加の失敗として扱う */
  readonly joined = ref(false)
  /** 受信しているトラックと、自分が公開しているトラック。SIDをキーにする */
  readonly tracks: Map<string, TrackInfo> = reactive(new Map())
  /** 効果音を除く、通話にいる全員。traQのルームの一覧は、遅れたり届かなかったりする */
  readonly participants = shallowRef<CallParticipant[]>([])
  readonly canPublish = ref(false)
  readonly isWebinar = ref(false)
  /** 発言権限の変更が返ってくるのを待っている人 */
  readonly pendingPermissionUserIds = reactive(new Set<string>())
  /** 発言権限が変わったことを、最後に伝えた知らせ */
  permissionNotice?: { id: number; release: () => void }
  readonly speakerIdentities = shallowRef<
    { identity: string; name?: string }[]
  >([])
  readonly screenSharePairs = shallowRef<ScreenSharePair[]>([])
  /** 端末ごとに変えた音量。identityをキーにする */
  readonly deviceVolumes = reactive(new Map<string, number>())
  /** 画面共有の、共有している端末ごとの音量。共有し直したり再接続したりしても変えない */
  readonly shareVolumes = reactive(new Map<string, number>())
  readonly isSubView = ref(false)
  /** 大きく表示しているトラックのSID */
  readonly selectedSid = ref<string>()
  /** カメラの背景に選んだファイル */
  readonly backgroundFile = shallowRef<File>()
  /**
   * 公開できたカメラと画面共有。再接続でSIDが変わっても引けるよう、トラックそのものをキーにする。
   * 公開し直せなかったものも止めるまで持ち、表示と停止はここも見る
   */
  readonly cameras = shallowReactive(new Map<LocalTrack, Camera>())
  /** 画面共有の映像トラックから、同じ共有の音声トラックを引く */
  readonly screenShares = shallowReactive(
    new Map<LocalTrack, LocalTrack | undefined>()
  )
  readonly starting = reactive<Record<StartKind, boolean>>({
    camera: false,
    screenShare: false,
    microphone: false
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

  constructor(
    channelId: string,
    room: Room,
    audioOutput: AudioOutput,
    receivedAudio: ReceivedAudio,
    microphoneSettings: MicrophoneSettings
  ) {
    this.channelId = channelId
    this.room = room
    this.audioOutput = audioOutput
    this.receivedAudio = receivedAudio
    this.microphoneSettings = microphoneSettings
  }

  get isClosed() {
    return this.closed
  }

  get microphone() {
    return this.mic.current
  }

  /** マイクの音を送っているか */
  get isMicOn() {
    return !!this.microphone && !this.microphone.isMuted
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
   * 映像やマイクの開始を始める。取得途中の資源は、停止・退出の時点でstopPendingで止める。
   * isCancelledは取り消されたかを返し、finishは開始を終えたら呼ぶ
   */
  start(kind: StartKind, stopPending: () => void) {
    this.starting[kind] = true
    const generation = this.startGenerations[kind]
    const release = this.hold(stopPending)
    const stopNow = () => {
      release()
      stopPending()
    }
    this.pendingStarts[kind].add(stopNow)
    const isCancelled = () =>
      this.closed || generation !== this.startGenerations[kind]
    return {
      isCancelled,
      finish: () => {
        release()
        this.pendingStarts[kind].delete(stopNow)
        // 開始の途中でマイクが外れると、代わりの開始が重なる
        this.starting[kind] = this.pendingStarts[kind].size > 0
      }
    }
  }

  cancelStarts(kind: StartKind) {
    this.starting[kind] = false
    this.startGenerations[kind]++
    const pending = Array.from(this.pendingStarts[kind])
    this.pendingStarts[kind].clear()
    pending.forEach(stop => stop())
  }

  private stopCamera(track: LocalTrack) {
    const camera = this.cameras.get(track)
    this.cameras.delete(track)
    camera?.stop()
  }

  /**
   * 映像トラックと、同じ共有の音声・カメラの加工を手元で止めて手放す。返り値は公開を取り下げるトラック
   */
  stopVideoTrack(track: LocalTrack): LocalTrack[] {
    const audio = this.screenShares.get(track)
    this.screenShares.delete(track)
    track.stop()
    audio?.stop()
    this.stopCamera(track)
    return audio ? [track, audio] : [track]
  }

  /**
   * 止まったトラックに結びついた資源を手放す
   */
  forgetTrack(track: LocalTrack) {
    this.screenShares.delete(track)
    // 共有の音声だけが終わったら、映像の共有は続ける
    for (const [video, audio] of this.screenShares) {
      if (audio === track) this.screenShares.set(video, undefined)
    }
    this.stopCamera(track)
    if (this.microphone?.track === track) this.stopMicrophone()
  }

  /**
   * 公開できたマイクを引き取る。前のものがあれば止める
   */
  adoptMicrophone(microphone: Microphone) {
    this.stopMicrophone()
    this.mic.current = microphone
  }

  /**
   * 持っている映像をすべて手元で止める。返り値は公開を取り下げるトラックで、取り下げは呼び出し側で行う
   */
  stopUnpublishedVideo(kind: VideoKind): LocalTrack[] {
    const tracks =
      kind === 'camera' ? this.cameras.keys() : this.screenShares.keys()
    return Array.from(tracks).flatMap(track => this.stopVideoTrack(track))
  }

  /** マイクを手元で止めて手放す。公開の取り下げは呼び出し側で行う */
  stopMicrophone() {
    const { microphone } = this
    this.mic.current = undefined
    microphone?.stop()
  }

  /** 効果音を鳴らす。スピーカーを決め直している間は、前のスピーカーから鳴らさない */
  async playSound(key: string) {
    const { mixer, mixerContext } = this
    if (!mixer || !mixerContext) return
    if (!this.audioOutput.isDecided(mixerContext)) return
    await mixer.playFileSource(key)
  }

  releaseLocalMedia() {
    this.stopMicrophone()
    this.stopUnpublishedVideo('camera')
    this.stopUnpublishedVideo('screenShare')
  }

  async close({ silent = false }: { silent?: boolean } = {}) {
    if (this.closed) return
    this.closed = true
    const endSound = silent ? undefined : this.playSound('qall_end').catch(noop)
    this.receivedAudio.close()
    this.audioOutput.close()
    const cleanups = Array.from(this.pendingCleanups)
    this.pendingCleanups.clear()
    cleanups.forEach(cleanup => cleanup())
    this.releaseLocalMedia()

    // 返ってこないことがあるので、待たずに片付ける
    this.room.disconnect().catch(e => {
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to disconnect', e)
    })
    if (endSound) await waitAtMost(endSound, END_SOUND_TIMEOUT_MS)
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
