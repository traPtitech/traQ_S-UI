/** flush() は保留中の callback の戻り値をそのまま返す。 */
const flushableDebounce = <Args extends unknown[], Result>(
  delay: number,
  callback: (...args: Args) => Result
) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Args | undefined

  const cancel = () => {
    clearTimeout(timer)
    pending = undefined
  }

  const flush = () => {
    if (!pending) return

    const args = pending
    cancel()
    return callback(...args)
  }

  const register = (...args: Args) => {
    clearTimeout(timer)
    pending = args
    timer = setTimeout(flush, delay)
  }

  return Object.assign(register, { cancel, flush })
}

export default flushableDebounce
