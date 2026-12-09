import mitt from 'mitt'

import qallEndMp3 from '/@/assets/se/qall_end.mp3'
import qallJoinedMp3 from '/@/assets/se/qall_joined.mp3'
import qallLeftMp3 from '/@/assets/se/qall_left.mp3'
import qallStartMp3 from '/@/assets/se/qall_start.mp3'
import { masterVolumeToGain } from '/@/lib/qall/audio'

import type ExtendedAudioContext from './ExtendedAudioContext'
import NodeMerger from './NodeMerger'

type StreamNodes = {
  source: MediaStreamAudioSourceNode
  volumeGain: GainNode
  analyser: AnalyserNode
}

type AudioStreamMixerEvents = {
  streamVolumeChange: string
}

/**
 * スピーカーに出力する音に対しての処理を行う
 *
 * @see https://github.com/traPtitech/traQ_S-UI/pull/3219
 */
export default class AudioStreamMixer {
  private _initializePromise: Promise<void>
  get initializePromise() {
    return this._initializePromise
  }

  readonly context: ExtendedAudioContext
  private readonly audioBufferMap = new Map<string, AudioBuffer>()
  private playingFileCount = 0
  private resumedForFiles = false
  private readonly streamMap = new Map<string, MediaStream>()
  private readonly streamNodesMap = new Map<string, StreamNodes>()
  private readonly nodeMerger: NodeMerger
  readonly masterVolumeGain: GainNode

  private masterVolume: number
  private readonly fileVolume = 0.25
  private readonly streamVolumeMap = new Map<string, number>()

  private readonly maxFileGain = 1
  private readonly maxStreamGain = 5

  readonly listener = mitt<AudioStreamMixerEvents>()

  constructor(context: ExtendedAudioContext, masterVolume: number) {
    this._initializePromise = this.initialize()

    this.context = context
    this.masterVolume = masterVolume

    this.nodeMerger = new NodeMerger(context)
    this.masterVolumeGain = this.context.createGain()
    this.setMasterVolume(this.masterVolume)

    this.nodeMerger.addOutput(this.masterVolumeGain)
    this.masterVolumeGain.connect(context.destination)
  }

  private async initialize() {
    await Promise.all([
      this.addFileSource('qall_start', qallStartMp3),
      this.addFileSource('qall_end', qallEndMp3),
      this.addFileSource('qall_joined', qallJoinedMp3),
      this.addFileSource('qall_left', qallLeftMp3)
    ])
  }

  /* stream manage methods */

  private async addFileSource(key: string, url: string) {
    const response = await fetch(url)
    const buffer = await response.arrayBuffer()

    const decodedData = await this.context.decodeAudio(buffer)
    this.audioBufferMap.set(key, decodedData)
  }

  private addStream(key: string, stream: MediaStream) {
    if (stream.getAudioTracks().length === 0) {
      throw new Error('Invalid audio stream')
    }
    this.streamMap.set(key, stream)
  }

  private async removeStream(key: string) {
    if (!this.streamMap.has(key)) {
      // eslint-disable-next-line no-console
      console.warn(
        'audioStreamMixer::removeStream: 同じstreamを重複して取り除こうとした可能性があります'
      )
      return
    }

    this.streamMap.delete(key)
  }

  /* node methods */

  private createStreamGainNode(key: string) {
    return this.context.createGainNode(
      this.getStreamVolume(key),
      this.maxStreamGain
    )
  }

  /* play methods */

  async playFileSource(key: string) {
    const buffer = this.audioBufferMap.get(key)
    if (!buffer) {
      throw new Error(`Unloaded buffer: key name of ${key}}`)
    }

    const source = this.context.createBufferSourceNode(buffer)
    const fileVolumeGain = this.context.createGainNode(
      this.fileVolume,
      this.maxFileGain
    )
    source.connect(fileVolumeGain)
    this.nodeMerger.addInput(fileVolumeGain)
    this.playingFileCount++

    let finished = false
    let finishPlaying = (): void => undefined
    const played = new Promise<void>(resolve => {
      finishPlaying = () => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        source.disconnect()
        fileVolumeGain.disconnect()
        this.playingFileCount--
        // 効果音のために動かしたときだけ、どの効果音も鳴っていなければ止める
        if (this.resumedForFiles && this.playingFileCount === 0) {
          this.resumedForFiles = false
          this.context.suspend().catch(() => undefined)
        }
        resolve()
      }
    })
    source.addEventListener('ended', finishPlaying, { once: true })
    // コンテキストが止まる・閉じる、再開が返ってこないとendedが来ないので、長さを過ぎたら終える
    const timer = setTimeout(finishPlaying, buffer.duration * 1000 + 1000)

    if (this.context.state === 'suspended') {
      this.resumedForFiles = true
      try {
        await Promise.race([this.context.resume(), played])
      } catch (e) {
        finishPlaying()
        throw e
      }
    }
    if (!finished) source.start(0)
    return played
  }

  async playStream(key: string) {
    // 通話の音声のためにも動かすので、効果音が終わっても止めない
    this.resumedForFiles = false
    if (this.context.state === 'suspended') {
      await this.context.resume()
    }
    const stream = this.streamMap.get(key)
    if (!stream) {
      throw new Error(`Unloaded stream: key name of ${key}}`)
    }

    const source = this.context.createMediaStreamSource(stream)
    const volumeGain = this.createStreamGainNode(key)
    const analyser = this.context.createAnalyserNode()
    source.connect(volumeGain)
    volumeGain.connect(analyser)
    this.nodeMerger.addInput(volumeGain)

    // register audio for chrome
    const audio = document.createElement('audio')
    audio.srcObject = stream
    audio.volume = 0

    this.streamNodesMap.set(key, {
      source,
      volumeGain,
      analyser
    })
  }

  stopStream(key: string) {
    const stream = this.streamMap.get(key)
    if (!stream) {
      throw new Error(`Unloaded stream: key name of ${key}}`)
    }

    const nodes = this.streamNodesMap.get(key)
    if (!nodes) {
      throw new Error(`Not started stream: key name of ${key}}`)
    }

    stream.getTracks().forEach(track => {
      track.stop()
    })
    nodes.source.disconnect()
    nodes.volumeGain.disconnect()
    nodes.analyser.disconnect()
  }

  async addAndPlayStream(key: string, stream: MediaStream) {
    if (this.streamMap.has(key)) {
      await this.stopAndRemoveStream(key)
    }

    this.addStream(key, stream)
    await this.playStream(key)
  }

  async stopAndRemoveStream(key: string) {
    this.stopStream(key)
    await this.removeStream(key)
  }

  /* volume methods */

  getStreamVolume(key: string) {
    return this.streamVolumeMap.get(key) ?? 1
  }

  setStreamVolume(key: string, volume: number) {
    const v = Math.max(0, Math.min(1, volume))

    const nodes = this.streamNodesMap.get(key)
    if (!nodes) return

    this.streamVolumeMap.set(key, v)
    this.context.setGainNodeVolume(nodes.volumeGain, v, this.maxStreamGain)
    this.listener.emit('streamVolumeChange', key)
  }

  setMasterVolume(volume: number) {
    const v = Math.max(0, Math.min(1, volume))
    this.masterVolumeGain.gain.value = masterVolumeToGain(v)
  }

  /* analyze methods */

  getLevelOfStream(key: string) {
    const nodes = this.streamNodesMap.get(key)
    if (!nodes) {
      return 0
    }
    return this.context.getLevelFromNode(nodes.analyser)
  }
}
