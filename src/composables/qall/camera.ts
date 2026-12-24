import {
  VirtualBackgroundProcessor,
  type VirtualBackgroundProcessorOptions
} from '@shiguredo/virtual-background'
import type { LocalVideoTrack } from 'livekit-client'

import {
  createFileBackground,
  createScreenBackground
} from '/@/lib/qall/cameraBackground'
import { CameraTrack } from '/@/lib/qall/cameraTrack'
import { isScreenPickerClosed } from '/@/lib/qall/screenPicker'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import { publishVideoMedia, withdrawTrack, withdrawTracks } from './localTracks'

const virtualBackgroundAssetsPath =
  'https://cdn.jsdelivr.net/npm/@shiguredo/virtual-background@latest/dist'

const { addErrorToast } = useToastStore()

export type BackgroundType = 'original' | 'blur' | 'file' | 'screen'

export type CameraOptions = {
  device?: MediaDeviceInfo
  backgroundType: BackgroundType
  backgroundFile?: File
}

/** 背景に映す画面を選ぶ。選ばずに閉じたらundefined */
const pickScreen = async () => {
  try {
    return await navigator.mediaDevices.getDisplayMedia({ video: true })
  } catch (e) {
    if (isScreenPickerClosed(e)) return undefined
    throw e
  }
}

/**
 * 1つのカメラ。取ってから止めるまでの資源を、公開する前も後もここだけで持つ
 */
export class Camera {
  isStopped = false
  private source?: MediaStreamVideoTrack
  private processor?: VirtualBackgroundProcessor
  /** 背景に映す画面 */
  private screen?: MediaStream
  private disposeBackground?: () => void
  private track?: LocalVideoTrack

  /**
   * カメラを取り、背景を加工したトラックを用意する。
   * 途中で止められたか、背景の画面選択を閉じたらundefined。失敗したら、取れた分を止めて投げる
   */
  async open({ device, backgroundType, backgroundFile }: CameraOptions) {
    try {
      // 画面選択はクリック直後でないと開けないので、カメラの許可より先に始める
      if (backgroundType === 'screen') {
        this.screen = await pickScreen()
        if (this.stopIfLate() || !this.screen) return undefined
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: device?.deviceId }
      })
      const source = stream.getVideoTracks()[0]
      this.source = source
      if (this.stopIfLate()) return undefined
      if (!source) throw new Error('Failed to get video track')

      const processor = new VirtualBackgroundProcessor(
        virtualBackgroundAssetsPath
      )
      this.processor = processor
      const options = await this.prepareBackground(
        backgroundType,
        backgroundFile
      )
      if (this.stopIfLate()) return undefined
      const track = new CameraTrack(
        await processor.startProcessing(source, options)
      )
      this.track = track
      return this.stopIfLate() ? undefined : track
    } catch (e) {
      this.stop()
      throw e
    }
  }

  /** 背景を選んでいるのに実際の背景を映さないよう、用意できなければ投げる */
  private async prepareBackground(
    type: BackgroundType,
    file: File | undefined
  ): Promise<VirtualBackgroundProcessorOptions> {
    if (type === 'original') return {}
    if (type === 'blur') return { blurRadius: 10 }
    const hold = (dispose: () => void) => {
      this.disposeBackground = dispose
    }
    if (type === 'file') {
      if (!file) throw new Error('The background file is not selected')
      return { backgroundImage: await createFileBackground(file, hold) }
    }
    if (!this.screen) throw new Error('The background screen is not selected')
    return { backgroundImage: await createScreenBackground(this.screen, hold) }
  }

  /** 止めた後に届いた資源も止める。止められているか */
  private stopIfLate() {
    if (this.isStopped) this.stop()
    return this.isStopped
  }

  /** カメラが外れたら呼ぶ。すでに外れていたら、すぐに呼ぶ。動いているか */
  onUnplugged(handler: () => void) {
    if (this.source?.readyState === 'ended') {
      handler()
      return false
    }
    this.source?.addEventListener('ended', handler, { once: true })
    return true
  }

  stop() {
    this.isStopped = true
    this.processor?.stopProcessing()
    this.source?.stop()
    this.screen?.getTracks().forEach(t => t.stop())
    this.disposeBackground?.()
    this.track?.stop()
  }
}

/** カメラが外れると加工した映像は止まったままになるので、カメラを止める */
const stopUnpluggedCamera = async (
  target: CallSession,
  track: LocalVideoTrack
) => {
  if (target.isClosed || !target.cameras.has(track)) return
  addErrorToast('カメラが使えなくなったため、カメラを止めました')
  await withdrawTracks(
    target.room.localParticipant,
    target.stopVideoTrack(track)
  ).catch(e => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to withdraw the unplugged camera', e)
  })
}

const publishCamera = async (
  target: CallSession,
  camera: Camera,
  track: LocalVideoTrack
) => {
  if (camera.isStopped) return false
  const { localParticipant } = target.room
  try {
    await publishVideoMedia(localParticipant, track)
  } catch (e) {
    camera.stop()
    await withdrawTrack(localParticipant, track)
    throw e
  }
  if (camera.isStopped || !track.sid) {
    camera.stop()
    await withdrawTrack(localParticipant, track)
    return false
  }
  target.cameras.set(track, camera)
  return camera.onUnplugged(() => void stopUnpluggedCamera(target, track))
}

/** @returns カメラを始められたか */
export const startCamera = async (
  target: CallSession,
  options: CameraOptions
): Promise<boolean> => {
  const camera = new Camera()
  const { isCancelled, finish } = target.start('camera', () => camera.stop())
  try {
    const track = await camera.open(options)
    if (!track) return false
    return await target.runVideoOperation(() =>
      publishCamera(target, camera, track)
    )
  } catch (e) {
    // 取り消しで止めたトラックの公開が失敗しても知らせない
    if (isCancelled()) return false
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('カメラの共有に失敗しました')
    return false
  } finally {
    finish()
  }
}
