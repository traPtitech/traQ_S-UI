/**
 * マイクを開いている間に処理をする。使っている間しか機器の名前を返さないブラウザがある
 *
 * @param signal 中断すると、処理を待たずにマイクを止める。後から取れたマイクも、その場で止める
 * @returns マイクを開けたか
 */
export const withOpenMicrophone = async (
  signal: AbortSignal,
  operation: () => Promise<void>
) => {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    return false
  }
  const stop = () => stream.getTracks().forEach(track => track.stop())
  signal.addEventListener('abort', stop)
  try {
    if (!signal.aborted) await operation()
    return true
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
