import {
  VirtualBackgroundProcessor,
  type VirtualBackgroundProcessorOptions
} from '@shiguredo/virtual-background'
import type { LocalVideoTrack } from 'livekit-client'

import {
  type BackgroundType,
  type ProcessedBackground,
  createFileBackground,
  createScreenBackground
} from '/@/lib/qall/cameraBackground'
import { CameraTrack } from '/@/lib/qall/cameraTrack'
import { isDeviceDenied, isDeviceMissing } from '/@/lib/qall/deviceError'
import { isScreenPickerClosed } from '/@/lib/qall/screenPicker'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import {
  isEnded,
  publishVideoMedia,
  withdrawTrack,
  withdrawTracks
} from './localTracks'

const virtualBackgroundAssetsPath =
  'https://cdn.jsdelivr.net/npm/@shiguredo/virtual-background@latest/dist'

const { addErrorToast } = useToastStore()

type CameraOptions = {
  /** 使うカメラ。空なら、許可する前などでIDが分からないので、ブラウザに任せる */
  deviceId?: string
  backgroundType: BackgroundType
  backgroundFile?: File
}

/** 使えなくなったもの。カメラが外れたか、背景に映す画面の共有が終わったか、加工が止まったか */
type CameraLoss = 'camera' | 'background' | 'processing'
/** missing: 始めようとしたカメラがなかった。unreadable: 背景のファイルを読めなかった */
type CameraProblem = CameraLoss | 'missing' | 'denied' | 'unreadable'

const problemMessages: Record<CameraProblem, string> = {
  camera: 'カメラが使えなくなったため、カメラを止めました',
  background: '背景に映す画面の共有が終わったため、カメラを止めました',
  processing: '背景を加工できなくなったため、カメラを止めました',
  denied: 'カメラの使用が許可されていません。ブラウザの設定を確認してください',
  missing:
    'カメラが見つからないため、共有を始められませんでした。カメラの接続と設定を確認してください',
  unreadable:
    '背景のファイルを読み込めないため、カメラを始められませんでした。ほかのファイルを選んでください'
}

class CameraError extends Error {
  readonly problem: CameraProblem

  constructor(problem: CameraProblem, options?: ErrorOptions) {
    super(`The camera cannot be used (${problem})`, options)
    this.problem = problem
  }
}

/** 選んだカメラがなければ投げる。ほかのカメラに替えると、見せるつもりのない映像を公開してしまう */
const getCameraStream = async (deviceId: string | undefined) => {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId } } : true
    })
  } catch (e) {
    if (isDeviceMissing(e)) throw new CameraError('missing', { cause: e })
    if (isDeviceDenied(e)) throw new CameraError('denied', { cause: e })
    throw e
  }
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
   * カメラを取り、背景を選んでいれば加工したトラックを用意する。
   * 途中で止められたか、背景の画面選択を閉じたらundefined。失敗したら、取れた分を止めて投げる
   */
  async open(options: CameraOptions) {
    try {
      // 画面選択はクリック直後でないと開けないので、カメラの許可より先に始める
      if (options.backgroundType === 'screen') {
        this.screen = await pickScreen()
        if (this.stopIfLate() || !this.screen) return undefined
      }
      const source = await this.waitUnlessLost(
        getCameraStream(options.deviceId).then(stream =>
          this.adoptSource(stream)
        )
      )
      if (!source) return undefined
      return await this.waitUnlessLost(this.process(source, options))
    } catch (e) {
      this.stop()
      throw e
    }
  }

  /** 取れたカメラを持つ。待つ間に止められていたら、その場で止めてundefined */
  private adoptSource(stream: MediaStream) {
    const source = stream.getVideoTracks()[0]
    this.source = source
    if (this.stopIfLate()) return undefined
    if (!source) throw new Error('Failed to get video track')
    return source
  }

  /** 公開するトラックを用意する。途中で止められたらundefined */
  private async process(
    source: MediaStreamVideoTrack,
    { backgroundType, backgroundFile }: CameraOptions
  ) {
    // 加工すると、背景をそのまま映すときも人物を切り抜くモデルを読み込んで動かし続ける
    if (backgroundType === 'original') {
      this.track = new CameraTrack(source)
      return this.stopIfLate() ? undefined : this.track
    }
    const processor = new VirtualBackgroundProcessor(
      virtualBackgroundAssetsPath
    )
    this.processor = processor
    try {
      const background = await this.prepareBackground(
        backgroundType,
        backgroundFile
      )
      if (this.isStopped) return undefined
      this.track = new CameraTrack(
        await processor.startProcessing(source, background)
      )
      return this.isStopped ? undefined : this.track
    } finally {
      this.stopIfLate()
    }
  }

  /** 背景を選んでいるのに実際の背景を映さないよう、用意できなければ投げる */
  private async prepareBackground(
    type: ProcessedBackground,
    file: File | undefined
  ): Promise<VirtualBackgroundProcessorOptions> {
    if (type === 'blur') return { blurRadius: 10 }
    const hold = (dispose: () => void) => {
      this.disposeBackground = dispose
    }
    if (type === 'file') {
      if (!file) throw new Error('The background file is not selected')
      try {
        return { backgroundImage: await createFileBackground(file, hold) }
      } catch (e) {
        throw new CameraError('unreadable', { cause: e })
      }
    }
    if (!this.screen) throw new Error('The background screen is not selected')
    return { backgroundImage: await createScreenBackground(this.screen, hold) }
  }

  /**
   * 使えなくなったら、待つのをやめてカメラを止め、CameraErrorを投げる。
   * 終わった映像からは何も届かず、待っても終わらない
   */
  async waitUnlessLost<T>(operation: Promise<T>): Promise<T> {
    const lost = new Promise<never>((_, reject) => {
      this.onLost(loss => {
        this.stop()
        reject(new CameraError(loss))
      })
    })
    return await Promise.race([operation, lost])
  }

  /** 止めた後に届いた資源も止める。止められているか */
  private stopIfLate() {
    if (this.isStopped) this.stop()
    return this.isStopped
  }

  /** 使っているカメラ */
  get deviceId() {
    return this.source?.getSettings().deviceId
  }

  private get screenTrack() {
    return this.screen?.getVideoTracks()[0]
  }

  private get loss(): CameraLoss | undefined {
    if (this.screenTrack?.readyState === 'ended') return 'background'
    if (this.source?.readyState === 'ended') return 'camera'
    return this.track && isEnded(this.track) ? 'processing' : undefined
  }

  /** 使えなくなったら呼ぶ。すでに使えなければ、すぐに呼ぶ。まだ使えるか */
  onLost(handler: (loss: CameraLoss) => void) {
    if (this.loss) {
      handler(this.loss)
      return false
    }
    const notify = (loss: CameraLoss) => () => handler(loss)
    this.source?.addEventListener('ended', notify('camera'), { once: true })
    this.screenTrack?.addEventListener('ended', notify('background'), {
      once: true
    })
    // カメラが動いていても、加工に失敗すると、加工後のトラックだけが終わるブラウザがある
    this.track?.mediaStreamTrack.addEventListener(
      'ended',
      notify('processing'),
      { once: true }
    )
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

/** 外れても公開は残り、相手には止まった映像が見え続けるので、カメラを止める */
const stopLostCamera = async (
  target: CallSession,
  track: LocalVideoTrack,
  loss: CameraLoss
) => {
  if (target.isClosed || !target.cameras.has(track)) return
  addErrorToast(problemMessages[loss])
  await withdrawTracks(
    target.room.localParticipant,
    target.stopVideoTrack(track)
  )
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
  return camera.onLost(loss => void stopLostCamera(target, track, loss))
}

/** @returns 始めたカメラのID。始められなければfalse */
export const startCamera = async (
  target: CallSession,
  options: CameraOptions
): Promise<{ deviceId: string | undefined } | false> => {
  const camera = new Camera()
  const { isCancelled, finish } = target.start('camera', () => camera.stop())
  try {
    const track = await camera.open(options)
    if (!track) return false
    const isStarted = await camera.waitUnlessLost(
      target.runVideoOperation(() => publishCamera(target, camera, track))
    )
    return isStarted && { deviceId: camera.deviceId }
  } catch (e) {
    // 取り消しで止めたトラックの公開が失敗しても知らせない
    if (isCancelled()) return false
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast(
      e instanceof CameraError
        ? problemMessages[e.problem]
        : 'カメラの共有に失敗しました'
    )
    return false
  } finally {
    finish()
  }
}
