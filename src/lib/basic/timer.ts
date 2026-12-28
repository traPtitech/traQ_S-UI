export const wait = (ms: number) =>
  new Promise<void>(resolve => {
    setTimeout(() => {
      resolve()
    }, ms)
  })

/** 終わるまで待つ。msだけ待っても終わらなければ、待つのをやめてundefined */
export const waitAtMost = async <T>(
  promise: Promise<T>,
  ms: number
): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export const rAF = () =>
  new Promise(resolve => {
    requestAnimationFrame(resolve)
  })
