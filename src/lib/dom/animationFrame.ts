export const createAnimationFrameController = () => {
  let frameId: number | null = null

  const cancel = () => {
    if (frameId === null) return
    window.cancelAnimationFrame(frameId)
    frameId = null
  }

  return {
    request(callback: FrameRequestCallback) {
      cancel()

      frameId = window.requestAnimationFrame(timestamp => {
        frameId = null
        callback(timestamp)
      })
    },

    cancel,

    get isActive() {
      return frameId !== null
    }
  }
}
