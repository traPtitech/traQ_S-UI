import {
  type AudioPlayer,
  applySinkId,
  canChangeSpeaker,
  hasLostSpeaker,
  isUsing
} from './audio'

/** fallback: 既定のスピーカーで代わりに鳴らす。failed: 出力先を変えられなかった */
export type SpeakerProblem = 'fallback' | 'failed'

type Playback = {
  play: () => void
  attempt: number
  /** 今の出力先を決めたときの設定。決まっていなければundefined */
  decidedFor?: string
}

/**
 * 1回の通話の音を出すスピーカー。効果音も受信した音声もここから鳴らし始め、同じ出力先にそろえる
 */
export class AudioOutput {
  private readonly playbacks = new Map<AudioPlayer, Playback>()
  /** 出力先の変更は1つずつ行う。返ってこないことのある一覧の取得は、ここに含めない */
  private readonly switching = new WeakMap<AudioPlayer, Promise<boolean>>()
  private readonly reported = new Set<SpeakerProblem>()
  private lastDeviceId: string
  /** マイクを許可するまで、選んだスピーカーを使えないブラウザがある */
  private isMicrophoneSettled = false

  constructor(
    private readonly getDeviceId: () => string,
    /** 同じ問題は、スピーカーを選び直すまで一度だけ知らせる */
    private readonly onProblem: (problem: SpeakerProblem) => void
  ) {
    this.lastDeviceId = getDeviceId()
    navigator.mediaDevices?.addEventListener('devicechange', this.update)
  }

  /**
   * 出力先が決まるたびにplayを呼ぶ。決まる前に鳴らすと、既定のスピーカーから出る。
   * スピーカーが外れると止まるので、決め直した後にも鳴らす。
   * 決められなければ、鳴っている音は今の出力先で続け、まだ鳴らしていない音は次に決まるまで鳴らさない
   */
  start(player: AudioPlayer, play: () => void) {
    this.playbacks.set(player, { play, attempt: 0 })
    void this.apply(player)
  }

  /** 今の設定での出力先が決まっているか。決まっていなければ、前のスピーカーにつながっているかもしれない */
  isDecided(player: AudioPlayer) {
    const decidedFor = this.playbacks.get(player)?.decidedFor
    return decidedFor !== undefined && decidedFor === this.getDeviceId()
  }

  remove(player: AudioPlayer) {
    this.playbacks.delete(player)
  }

  /** 出力先の設定や、つながっているスピーカーが変わったら、決め直す */
  readonly update = () => {
    const deviceId = this.getDeviceId()
    if (deviceId !== this.lastDeviceId) this.reported.clear()
    this.lastDeviceId = deviceId
    for (const player of this.playbacks.keys()) void this.apply(player)
  }

  /** マイクの許可を待ち終えたら、使えなかったスピーカーを試し直す */
  settleMicrophone() {
    this.isMicrophoneSettled = true
    this.update()
  }

  close() {
    navigator.mediaDevices?.removeEventListener('devicechange', this.update)
    this.playbacks.clear()
  }

  private async apply(player: AudioPlayer) {
    const playback = this.playbacks.get(player)
    if (!playback) return
    const attempt = ++playback.attempt
    const isLatest = () =>
      this.playbacks.get(player) === playback && playback.attempt === attempt
    const deviceId = this.getDeviceId()

    await this.switching.get(player)
    if (!isLatest()) return
    const decide = () => {
      playback.decidedFor = deviceId
      playback.play()
    }
    if (!canChangeSpeaker(player)) {
      decide()
      return
    }
    // 選んだスピーカーになっていれば、返ってこないことのある一覧を待たずに鳴らす
    const isChosen = deviceId !== '' && isUsing(player, deviceId)
    if (isChosen) decide()
    // 使っているスピーカーが外れても、同じIDの設定は成功するので、先に確かめる
    const isLost = await hasLostSpeaker(player, deviceId)
    if (!isLatest() || (isChosen && !isLost)) return

    if (isLost || !isUsing(player, deviceId)) playback.decidedFor = undefined
    const switching = this.switchTo(player, deviceId, isLost, isLatest)
    this.switching.set(player, switching)
    if ((await switching) && isLatest()) decide()
  }

  /** @returns 選んだスピーカーか、代わりの既定のスピーカーに決まったか */
  private async switchTo(
    player: AudioPlayer,
    deviceId: string,
    isLost: boolean,
    isLatest: () => boolean
  ) {
    if (!isLost && (await applySinkId(player, deviceId)) !== 'failed') {
      return true
    }
    // 外れたスピーカーは、マイクの許可を待っても使えない
    const mayWorkLater = !isLost && deviceId !== '' && !this.isMicrophoneSettled
    if (!isLatest() || mayWorkLater) return false
    const canFallBack =
      deviceId !== '' && (await applySinkId(player, '')) === 'applied'
    if (isLatest()) this.report(canFallBack ? 'fallback' : 'failed')
    return canFallBack
  }

  private report(problem: SpeakerProblem) {
    if (this.reported.has(problem)) return
    this.reported.add(problem)
    this.onProblem(problem)
  }
}
