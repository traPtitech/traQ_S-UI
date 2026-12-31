import { loadImage } from '/@/lib/resize/canvas'

describe('loadImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects when the image cannot be loaded', async () => {
    const image = new Image()

    vi.stubGlobal(
      'Image',
      class {
        constructor() {
          return image
        }
      }
    )

    const result = loadImage('blob:broken')
    image.dispatchEvent(new Event('error'))

    await expect(result).rejects.toBeInstanceOf(Event)
  })
})
