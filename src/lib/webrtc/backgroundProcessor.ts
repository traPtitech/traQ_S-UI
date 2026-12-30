import {
  VirtualBackgroundProcessor,
  type VirtualBackgroundProcessorOptions
} from '@shiguredo/virtual-background'
import { version } from '@shiguredo/virtual-background/package.json'
import type { Track, TrackProcessor } from 'livekit-client'

const assetsPath = import.meta.env.DEV
  ? '/node_modules/@shiguredo/virtual-background/dist'
  : `/assets/virtual-background/${version}`

type BackgroundType = 'blur' | 'file' | 'screen'

const createVideoBackground = async (
  source: File | MediaStream,
  signal?: AbortSignal
) => {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true

  if (source instanceof File) {
    video.loop = true
    video.src = URL.createObjectURL(source)
  } else {
    video.srcObject = source
  }

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    video.pause()

    if (source instanceof File) {
      URL.revokeObjectURL(video.src)
      video.removeAttribute('src')
    } else {
      source.getTracks().forEach(track => track.stop())
      video.srcObject = null
    }
  }

  // 背景の切り抜きには videoWidth / videoHeight ではなく要素の寸法が使われる。
  const resize = () => {
    video.width = video.videoWidth
    video.height = video.videoHeight
  }

  video.onresize = resize

  signal?.addEventListener('abort', dispose)

  try {
    signal?.throwIfAborted()
    await video.play()
    signal?.throwIfAborted()
    resize()
    return { options: { backgroundImage: video }, dispose }
  } catch (error) {
    dispose()
    throw error
  } finally {
    signal?.removeEventListener('abort', dispose)
  }
}

type Background = {
  options: VirtualBackgroundProcessorOptions
  dispose?: () => void
}

const createBackground = async (
  type: BackgroundType,
  file?: File,
  signal?: AbortSignal
): Promise<Background> => {
  if (type === 'blur') return { options: { blurRadius: 10 } }

  if (type === 'screen') {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
    return createVideoBackground(stream, signal)
  }

  if (file?.type.startsWith('video/')) {
    return createVideoBackground(file, signal)
  }

  if (file?.type.startsWith('image/')) {
    const image = await createImageBitmap(file)
    return { options: { backgroundImage: image }, dispose: () => image.close() }
  }

  throw new Error('背景に使用できる画像または動画を選択してください')
}

export const createBackgroundProcessor = (
  type: BackgroundType,
  file?: File,
  signal?: AbortSignal
): TrackProcessor<Track.Kind.Video> => {
  const processor = new VirtualBackgroundProcessor(assetsPath)
  let background: Background | undefined

  const stopProcessing = () => {
    const track = processor.getProcessedTrack()
    processor.stopProcessing()
    track?.stop()
  }

  const releaseBackground = () => {
    background?.dispose?.()
    background = undefined
  }

  const dispose = () => {
    stopProcessing()
    releaseBackground()
  }

  return {
    name: 'virtual-background',
    async init({ track }) {
      try {
        background ??= await createBackground(type, file, signal)
        signal?.throwIfAborted()
        signal?.addEventListener('abort', releaseBackground)

        this.processedTrack = await processor.startProcessing(
          track as MediaStreamVideoTrack,
          background.options
        )
        signal?.throwIfAborted()
      } catch (error) {
        dispose()
        throw error
      } finally {
        signal?.removeEventListener('abort', releaseBackground)
      }
    },

    async restart(options) {
      stopProcessing()
      await this.init(options)
    },

    async destroy() {
      dispose()
    }
  }
}
