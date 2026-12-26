import { hasLostSpeaker, setAudioContextSinkId } from './audio'

/** fallback: 既定のスピーカーで代わりに鳴らす。failed: 出力先を変えられなかった */
export type SpeakerProblem = 'fallback' | 'failed'

type Playback = {
  play: () => void
  attempt: number
  operation: Promise<void>
}

/**
 * 1回の通話の音を出すスピーカー。効果音も受信した音声もここから鳴らし始め、同じ出力先にそろえる
 */
export class AudioOutput {
  private readonly playbacks = new Map<AudioContext, Playback>()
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
   * スピーカーが外れるとcontextが止まるので、決め直した後にも鳴らす。
   * 決められなければ、鳴っている音は今の出力先で続け、まだ鳴らしていない音は次に決まるまで鳴らさない
   */
  start(context: AudioContext, play: () => void) {
    this.playbacks.set(context, {
      play,
      attempt: 0,
      operation: Promise.resolve()
    })
    this.apply(context)
  }

  remove(context: AudioContext) {
    this.playbacks.delete(context)
  }

  /** 出力先の設定や、つながっているスピーカーが変わったら、決め直す */
  readonly update = () => {
    const deviceId = this.getDeviceId()
    if (deviceId !== this.lastDeviceId) this.reported.clear()
    this.lastDeviceId = deviceId
    for (const context of this.playbacks.keys()) this.apply(context)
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

  private apply(context: AudioContext) {
    const playback = this.playbacks.get(context)
    if (!playback) return
    const attempt = ++playback.attempt
    const isLatest = () =>
      this.playbacks.get(context) === playback && playback.attempt === attempt
    playback.operation = playback.operation.then(async () => {
      if (!isLatest()) return
      const deviceId = this.getDeviceId()
      // 使っているスピーカーが外れても、同じIDの設定は成功するので、先に確かめる
      const result = (await hasLostSpeaker(context, deviceId))
        ? 'failed'
        : await setAudioContextSinkId(context, deviceId)
      if (!isLatest()) return
      if (result === 'failed') {
        if (deviceId !== '' && !this.isMicrophoneSettled) return
        const canFallBack =
          deviceId !== '' &&
          (await setAudioContextSinkId(context, '')) === 'applied'
        if (!isLatest()) return
        this.report(canFallBack ? 'fallback' : 'failed')
        if (!canFallBack) return
      }
      playback.play()
    })
  }

  private report(problem: SpeakerProblem) {
    if (this.reported.has(problem)) return
    this.reported.add(problem)
    this.onProblem(problem)
  }
}
