import imageCompression from 'browser-image-compression'

import { compressUploadImage } from '/@/lib/image/compressUploadImage'

vi.mock('browser-image-compression', () => ({ default: vi.fn() }))

describe('compressUploadImage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('preserves animated GIFs', async () => {
    const file = new File([], 'stamp.gif', { type: 'image/gif' })

    expect(await compressUploadImage(file, 'stamp')).toBe(file)
    expect(imageCompression).not.toHaveBeenCalled()
  })

  it.each([
    ['stamp', 1],
    ['icon', 2]
  ] as const)(
    'uses a same-origin worker library for %s with a %i MB limit',
    async (target, maxSizeMB) => {
      const file = new File([], 'image.png', { type: 'image/png' })
      await compressUploadImage(file, target)

      expect(imageCompression).toHaveBeenCalledExactlyOnceWith(file, {
        maxSizeMB,
        maxWidthOrHeight: 2000,
        useWebWorker: true,
        libURL: expect.any(String)
      })

      const libURL = vi.mocked(imageCompression).mock.calls[0]?.[1].libURL
      expect(new URL(libURL ?? '').origin).toBe(location.origin)
    }
  )
})
