const GRAVITY = 800
const STAMP_COUNT = 100

const createFlight = (x: number, y: number, bottom: number) => {
  const speed = 300 + Math.random() * 300
  const angle = ((Math.random() - 0.5) * 80 * Math.PI) / 180
  const vx = speed * Math.sin(angle)
  const vy = speed * Math.cos(angle)
  const spin = Math.random() * 360

  // 放物線が画面下端に達するまでの秒数
  const duration =
    (vy + Math.sqrt(vy ** 2 + 2 * GRAVITY * (bottom - y))) / GRAVITY

  const steps = Math.ceil(duration * 10)
  const keyframes = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (duration * i) / steps
    const left = x + vx * t
    const top = y - vy * t + (GRAVITY * t ** 2) / 2

    return {
      transform: `translate(${left}px, ${top}px)
        rotateX(${spin + 140 * t}deg)
        rotateY(${spin / 2 + 200 * t}deg)
        rotateZ(${spin + 260 * t}deg)
        scale(${Math.min(1, t * 3)})`
    }
  })

  return { keyframes, duration: duration * 1000 }
}

export const playStampConfetti = (
  layer: HTMLElement,
  bounds: DOMRectReadOnly,
  image: HTMLImageElement
) => {
  const bottom = layer.clientHeight
  const width = bounds.width / 2
  const height = (Math.min(bounds.bottom, bottom) - bounds.top) / 2
  if (width <= 0 || height <= 0) return

  const left = bounds.left + Math.random() * width
  const top = bounds.top + Math.random() * height

  for (let i = 0; i < STAMP_COUNT; i++) {
    const x = left + Math.random() * width
    const y = top + Math.random() * height
    const { keyframes, duration } = createFlight(x, y, bottom)

    // GIF の各コマの再生はブラウザに移譲
    const stamp = image.cloneNode() as HTMLImageElement
    layer.append(stamp)

    const flight = stamp.animate(keyframes, { duration, fill: 'forwards' })
    flight.onfinish = () => stamp.remove()
  }
}
