import type ExtendedAudioContext from './ExtendedAudioContext'
import type { NoiseSuppressionType } from './noiseSuppression'
import {
  createNoiseGateNode,
  createRnnoiseNode,
  createSpeexNode
} from './noiseSuppressorNodes'
import { getUserAudio } from './userMedia'

type Options = {
  /**
   * スピーカーから出ている音
   */
  outputNode: AudioNode
  audioInputDeviceId: string
  noiseSuppression: NoiseSuppressionType
  /**
   * -100のときはノイズゲートを無効にする
   */
  noiseGateThreshold: number
}

/**
 * マイクからの音に対しての処理を行う
 *
 * @see https://github.com/traPtitech/traQ_S-UI/pull/3219
 */
export default class LocalStreamManager {
  private _initializePromise: Promise<void>
  get initializePromise() {
    return this._initializePromise
  }

  private readonly context: ExtendedAudioContext
  private readonly options: Options

  inputStream!: MediaStream
  get outputStream() {
    return this.destination.stream
  }

  private isMuted = false
  private nodes: AudioNode[] = []
  private analyser!: AnalyserNode
  private readonly destination: MediaStreamAudioDestinationNode

  constructor(context: ExtendedAudioContext, options: Options) {
    this.context = context
    this.options = options

    this._initializePromise = this.initialize(options)

    this.destination = context.createMediaStreamDestination()
  }

  async initialize(options: Options) {
    await this.setInput(options)
  }

  deinitialize() {
    this.unsetInput()
  }

  private async setInput({
    audioInputDeviceId,
    noiseSuppression,
    noiseGateThreshold
  }: Options) {
    const newInputStream = await getUserAudio(audioInputDeviceId)
    this.unsetInput()

    this.inputStream = newInputStream
    this.setInputStreamTrackEnabled(!this.isMuted)

    this.analyser = this.context.createAnalyserNode()
    this.nodes.push(this.analyser)

    const source = this.context.createMediaStreamSource(this.inputStream)
    this.nodes.push(source)

    let lastNode: AudioNode = source

    if (noiseSuppression === 'rnnoise' || noiseSuppression === 'speex') {
      const suppressorNode =
        noiseSuppression === 'rnnoise'
          ? await createRnnoiseNode(this.context)
          : await createSpeexNode(this.context)
      this.nodes.push(suppressorNode)

      lastNode.connect(suppressorNode)
      lastNode = suppressorNode
    }

    if (noiseGateThreshold !== -100) {
      const noiseGateNode = await createNoiseGateNode(
        this.context,
        noiseGateThreshold
      )
      this.nodes.push(noiseGateNode)

      lastNode.connect(noiseGateNode)
      lastNode = noiseGateNode
    }

    lastNode.connect(this.analyser)
    lastNode.connect(this.destination)
  }

  private unsetInput() {
    this.inputStream?.getTracks().forEach(t => t.stop())

    for (const node of this.nodes) {
      node.disconnect()
    }
    this.nodes = []
  }

  /* set util methods */

  async setAudioInputDevice(audioInputDeviceId: string) {
    this.options.audioInputDeviceId = audioInputDeviceId

    await this.setInput(this.options)
  }

  async setNoiseSuppression(noiseSuppression: NoiseSuppressionType) {
    this.options.noiseSuppression = noiseSuppression

    await this.setInput(this.options)
  }

  async setNoiseGateThreshold(noiseGateThreshold: number) {
    this.options.noiseGateThreshold = noiseGateThreshold

    await this.setInput(this.options)
  }

  /* mute methods */

  mute() {
    this.isMuted = true
    this.setInputStreamTrackEnabled(false)
  }

  unmute() {
    this.isMuted = false
    this.setInputStreamTrackEnabled(true)
  }

  private setInputStreamTrackEnabled(v: boolean) {
    this.inputStream.getAudioTracks().forEach(track => {
      track.enabled = v
    })
  }

  /* analyze methods */

  getLevel() {
    if (!this.analyser) {
      return 0
    }

    return this.context.getLevelFromNode(this.analyser)
  }
}
