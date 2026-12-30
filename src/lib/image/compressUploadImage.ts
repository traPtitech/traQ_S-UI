import imageCompression from 'browser-image-compression'
import workerLibraryUrl from 'browser-image-compression/dist/browser-image-compression.js?url'

const compressibleTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/bmp'
])

const uploadLimitsMB = { icon: 2, stamp: 1 }

export const compressUploadImage = async (
  file: File,
  target: keyof typeof uploadLimitsMB
) => {
  if (!compressibleTypes.has(file.type)) return file

  return imageCompression(file, {
    maxSizeMB: uploadLimitsMB[target],
    // API の総画素数上限 (2560 × 1600) に正方形の画像も収める。
    maxWidthOrHeight: 2000,
    useWebWorker: true,
    libURL: new URL(workerLibraryUrl, location.href).href
  })
}
