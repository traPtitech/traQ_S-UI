import { setAudioContextSinkId } from './audio'

export type SpeakerProblem = 'fallback' | 'failed'

type Playback = {
  /** まだ鳴らし始めていなければ、鳴らし始める関数 */
  play?: () => void
  attempt: number
  operation: Promise<void>
}

/**
 * 1回の通話の音を出すスピーカー。効果音も受信した音声もここから鳴らし始め、同じ出力先にそろえる
 */
export class AudioOutput {
  private readonly playbacks = new Map<AudioContext, Playback>()
  private readonly reported = new Set<SpeakerProblem>()
  /** マイクを許可するまで、選んだスピーカーを使えないブラウザがある */
  private isMicrophoneSettled = false

  constructor(
    private readonly getDeviceId: () => string,
    /** 同じ問題は一度だけ知らせる */
    private readonly onProblem: (problem: SpeakerProblem) => void
  ) {}

  /** 出力先が決まったらplayを呼ぶ。決まる前に鳴らすと、既定のスピーカーから出る */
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

  /** 出力先の設定が変わったら、決め直す */
  update() {
    for (const context of this.playbacks.keys()) this.apply(context)
  }

  /** マイクの許可を待ち終えたら、使えなかったスピーカーを試し直す */
  settleMicrophone() {
    this.isMicrophoneSettled = true
    this.update()
  }

  close() {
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
      const result = await setAudioContextSinkId(context, deviceId)
      if (!isLatest()) return
      if (result === 'failed' && deviceId !== '') {
        if (!this.isMicrophoneSettled) return
        const fallback = await setAudioContextSinkId(context, '')
        if (!isLatest()) return
        this.report(fallback === 'applied' ? 'fallback' : 'failed')
      }
      const { play } = playback
      playback.play = undefined
      play?.()
    })
  }

  private report(problem: SpeakerProblem) {
    if (this.reported.has(problem)) return
    this.reported.add(problem)
    this.onProblem(problem)
  }
}
