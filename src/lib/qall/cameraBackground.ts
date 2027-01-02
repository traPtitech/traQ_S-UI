import { VirtualBackgroundProcessor } from '@shiguredo/virtual-background'

import { canShareScreen } from './screenPicker'

export type ProcessedBackground = 'blur' | 'file' | 'screen'
export type BackgroundType = 'original' | ProcessedBackground

/** この端末で使える背景 */
export const getSupportedBackgrounds = (): BackgroundType[] => {
  if (!VirtualBackgroundProcessor.isSupported()) return ['original']
  const backgrounds: BackgroundType[] = ['original', 'blur', 'file']
  return canShareScreen() ? [...backgrounds, 'screen'] : backgrounds
}

/** 背景を片付ける関数を渡す。読み込み中に片付けると、読み込みは失敗する */
type Hold = (dispose: () => void) => void

const waitForVideo = (video: HTMLVideoElement) =>
  new Promise<HTMLVideoElement>((resolve, reject) => {
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.play().catch(e => {
          // eslint-disable-next-line no-console
          console.warn('[Qall] failed to play the background video', e)
        })
        resolve(video)
      },
      { once: true }
    )
    video.addEventListener(
      'error',
      () => reject(video.error ?? new Error('Failed to load the video')),
      { once: true }
    )
  })

/**
 * 動画の要素をそのまま背景にする。canvasに写し続けると、タブを隠している間は背景が止まる
 */
const createVideoBackground = async (
  video: HTMLVideoElement,
  hold: Hold,
  release?: () => void
) => {
  // 読み込み中に片付けると、動画はloadedmetadataもerrorも出さない
  let abandon = (): void => undefined
  const disposed = new Promise<never>((_, reject) => {
    abandon = () => reject(new Error('The background video was disposed'))
  })
  hold(() => {
    video.pause()
    video.removeAttribute('src')
    video.srcObject = null
    video.load()
    release?.()
    abandon()
  })
  await Promise.race([waitForVideo(video), disposed])
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error('The background video has no picture')
  }
  // 加工する側は、要素の大きさを映像の大きさとして切り抜く
  const fitToPicture = () => {
    video.width = video.videoWidth
    video.height = video.videoHeight
  }
  fitToPicture()
  video.addEventListener('resize', fitToPicture)
  return video
}

export const createFileBackground = async (file: File, hold: Hold) => {
  if (file.type.startsWith('image/')) {
    const imageBitmap = await createImageBitmap(file)
    hold(() => imageBitmap.close())
    return imageBitmap
  }
  if (file.type.startsWith('video/')) {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    // ないと、iPhoneでは全画面で開く
    video.playsInline = true
    video.src = url
    video.muted = true
    video.loop = true
    return await createVideoBackground(video, hold, () =>
      URL.revokeObjectURL(url)
    )
  }
  throw new Error(`Unsupported background file type: ${file.type}`)
}

export const createScreenBackground = (screen: MediaStream, hold: Hold) => {
  const video = document.createElement('video')
  video.srcObject = screen
  video.autoplay = true
  video.muted = true
  return createVideoBackground(video, hold)
}
