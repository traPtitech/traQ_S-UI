type WebkitWindow = Window &
  typeof globalThis & {
    webkitAudioContext: AudioContext
  }

const _AudioContext =
  window.AudioContext || (window as WebkitWindow).webkitAudioContext

// TODO: Safari 14.1未満とiOS Safari 14.5未満はnodeのconstructorなどに対応していない

export default class ExtendedAudioContext extends _AudioContext {
  /* node methods */

  createBufferSourceNode(buffer: AudioBuffer) {
    const node = this.createBufferSource()
    node.buffer = buffer
    return node
  }

  createGainNode(volume: number, maxGain: number) {
    const node = this.createGain()
    this.setGainNodeVolume(node, volume, maxGain)
    return node
  }

  setGainNodeVolume(node: GainNode, volume: number, maxGain: number) {
    node.gain.value = this.calcVolumeValue(volume, maxGain)
  }

  /* util methods */

  private calcVolumeValue(v: number, maxGain: number): number {
    return v ** 2 * maxGain
  }

  decodeAudio(buffer: ArrayBuffer) {
    return new Promise<AudioBuffer>((resolve, reject) => {
      super.decodeAudioData(buffer, resolve, reject)
    })
  }
}
