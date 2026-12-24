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

const drawVideoToCanvas = (video: HTMLVideoElement) => {
  const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
  const canvasCtx = canvas.getContext('2d', {
    desynchronized: true
  })
  if (!canvasCtx) throw new Error('Failed to create a canvas context')
  let frame = 0
  let disposed = false
  const updateCanvas = () => {
    if (disposed) return
    canvasCtx.drawImage(video, 0, 0)
    frame = requestAnimationFrame(updateCanvas)
  }
  updateCanvas()
  return {
    canvas,
    dispose: () => {
      disposed = true
      cancelAnimationFrame(frame)
    }
  }
}

const createVideoBackground = async (
  video: HTMLVideoElement,
  hold: Hold,
  release?: () => void
) => {
  const background: { drawing?: ReturnType<typeof drawVideoToCanvas> } = {}
  // 読み込み中に片付けると、動画はloadedmetadataもerrorも出さない
  let abandon = (): void => undefined
  const disposed = new Promise<never>((_, reject) => {
    abandon = () => reject(new Error('The background video was disposed'))
  })
  hold(() => {
    background.drawing?.dispose()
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
  background.drawing = drawVideoToCanvas(video)
  return background.drawing.canvas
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
