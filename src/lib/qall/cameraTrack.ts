import { LocalVideoTrack, Track } from 'livekit-client'

/**
 * LiveKitはモバイルで背景に回ったカメラを無効にするが、渡したトラックは前面に戻っても有効に戻さない
 */
export class CameraTrack extends LocalVideoTrack {
  private readonly enableInForeground = () => {
    if (
      document.visibilityState === 'visible' &&
      !this.isMuted &&
      this.mediaStreamTrack.readyState === 'live'
    ) {
      this.mediaStreamTrack.enabled = true
    }
  }

  constructor(mediaTrack: MediaStreamTrack) {
    super(mediaTrack, undefined, true)
    this.source = Track.Source.Camera
    document.addEventListener('visibilitychange', this.enableInForeground)
  }

  override stop() {
    document.removeEventListener('visibilitychange', this.enableInForeground)
    super.stop()
  }
}
