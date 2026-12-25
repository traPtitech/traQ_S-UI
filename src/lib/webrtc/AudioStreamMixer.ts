import qallEndMp3 from '/@/assets/se/qall_end.mp3'
import qallJoinedMp3 from '/@/assets/se/qall_joined.mp3'
import qallLeftMp3 from '/@/assets/se/qall_left.mp3'
import qallStartMp3 from '/@/assets/se/qall_start.mp3'
import { masterVolumeToGain } from '/@/lib/qall/audio'

import type ExtendedAudioContext from './ExtendedAudioContext'
import NodeMerger from './NodeMerger'

/**
 * 通話の効果音を鳴らす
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
  private readonly nodeMerger: NodeMerger
  readonly masterVolumeGain: GainNode

  private masterVolume: number
  private readonly fileVolume = 0.25
  private readonly maxFileGain = 1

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

  private async addFileSource(key: string, url: string) {
    const response = await fetch(url)
    const buffer = await response.arrayBuffer()

    const decodedData = await this.context.decodeAudio(buffer)
    this.audioBufferMap.set(key, decodedData)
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

  setMasterVolume(volume: number) {
    const v = Math.max(0, Math.min(1, volume))
    this.masterVolumeGain.gain.value = masterVolumeToGain(v)
  }
}
