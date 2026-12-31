import type { Track } from 'livekit-client'

import {
  canChangeSpeaker,
  createPlaybackContext,
  masterVolumeToGain,
  resumeOnGesture,
  resumePlayer
} from './audio'
import type { AudioOutput } from './audioOutput'

export type Voice = {
  setVolume: (volume: number) => void
  stop: () => void
}

const createWebAudio = () => {
  const context = createPlaybackContext()
  return context && { context, master: context.createGain() }
}

const rampTo = ({ gain, context }: GainNode, volume: number) => {
  gain.exponentialRampToValueAtTime(
    Math.max(volume, 1e-44),
    context.currentTime + 0.2
  )
}

/**
 * 1回の通話で受信した音声を鳴らす。1つのcontextにまとめ、出力先・主音量・再開を全員でそろえる
 */
export class ReceivedAudio {
  /** なければ、audio要素からそのまま鳴らす。音量は100%までになる */
  private readonly webAudio = createWebAudio()
  private readonly stopResuming?: () => void
  private readonly voices = new Set<Voice>()
  /** 出力先が決まるまで、鳴らすのを待っている音声 */
  private readonly waiting = new Set<() => void>()
  /** 要素の音量には主音量も掛けておくので、変わったら掛け直す */
  private readonly elementVolumes = new Map<HTMLMediaElement, number>()
  private masterGain: number

  constructor(
    private readonly output: AudioOutput,
    masterVolume: number
  ) {
    this.masterGain = masterVolumeToGain(masterVolume)
    if (!this.webAudio) return
    const { context, master } = this.webAudio
    master.gain.value = this.masterGain
    master.connect(context.destination)
    this.stopResuming = resumeOnGesture(context)
    output.start(context, () => {
      this.waiting.forEach(connect => connect())
      this.waiting.clear()
      resumePlayer(context)
    })
  }

  /** 音を鳴らすスピーカーを選べるか */
  get isSpeakerSelectable() {
    return canChangeSpeaker(
      this.webAudio?.context ?? HTMLMediaElement.prototype
    )
  }

  setMasterVolume(masterVolume: number) {
    this.masterGain = masterVolumeToGain(masterVolume)
    if (this.webAudio) rampTo(this.webAudio.master, this.masterGain)
    for (const element of this.elementVolumes.keys()) this.applyVolume(element)
  }

  play(track: Track, element: HTMLMediaElement, volume: number): Voice {
    // 同じ端末の画面共有は1つのMediaStreamにまとまって届き、最初の音声しか鳴らせない
    const stream = new MediaStream([track.mediaStreamTrack])
    // 出力先が決まる前や、contextからも鳴らすときに、要素から鳴らさない
    element.muted = true
    // chromeだと一回要素に入れないと上手く再生してくれない。
    // track.attach()でつなぐと、デバイスの抜き差しでLiveKitにも出力先を変えられる
    element.srcObject = stream
    resumePlayer(element)
    const playing = this.webAudio
      ? this.playThroughContext(this.webAudio, stream, volume)
      : this.playThroughElement(element, volume)
    const voice: Voice = {
      setVolume: playing.setVolume,
      stop: () => {
        if (!this.voices.delete(voice)) return
        playing.stop()
        element.srcObject = null
      }
    }
    this.voices.add(voice)
    return voice
  }

  close() {
    this.voices.forEach(voice => voice.stop())
    this.stopResuming?.()
    if (!this.webAudio) return
    const { context } = this.webAudio
    this.output.remove(context)
    context.close().catch(() => undefined)
  }

  private playThroughContext(
    { context, master }: { context: AudioContext; master: GainNode },
    stream: MediaStream,
    volume: number
  ): Voice {
    const gain = context.createGain()
    gain.gain.value = volume
    const source = context.createMediaStreamSource(stream)
    source.connect(gain)
    const connect = () => gain.connect(master)
    // 決め直している間も鳴っている音声は止めないので、masterは前のスピーカーにつながっている
    if (this.output.isDecided(context)) connect()
    else this.waiting.add(connect)
    return {
      setVolume: v => rampTo(gain, v),
      stop: () => {
        this.waiting.delete(connect)
        source.disconnect()
        gain.disconnect()
      }
    }
  }

  private playThroughElement(element: HTMLMediaElement, volume: number): Voice {
    const setVolume = (v: number) => {
      this.elementVolumes.set(element, v)
      this.applyVolume(element)
    }
    setVolume(volume)
    const stopResuming = resumeOnGesture(element)
    // 設定画面などに移ると、文書から外れて止まる
    const resumeIfDetached = () => {
      if (!element.isConnected) resumePlayer(element)
    }
    element.addEventListener('pause', resumeIfDetached)
    this.output.start(element, () => {
      element.muted = false
      resumePlayer(element)
    })
    return {
      setVolume,
      stop: () => {
        this.elementVolumes.delete(element)
        element.removeEventListener('pause', resumeIfDetached)
        stopResuming()
        this.output.remove(element)
      }
    }
  }

  private applyVolume(element: HTMLMediaElement) {
    const volume = this.elementVolumes.get(element) ?? 0
    element.volume = Math.min(volume * this.masterGain, 1)
  }
}
