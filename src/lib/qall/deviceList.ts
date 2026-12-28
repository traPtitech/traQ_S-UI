/**
 * マイクを開いて、名前の分かる機器の一覧を取る
 *
 * @param signal 中断すると、一覧を待たずにマイクを止める。後から取れたマイクも、その場で止める
 * @returns マイクを開いている間に取った一覧。取れないか、中断したらundefined
 */
export const listDevicesWithMicrophone = async (signal: AbortSignal) => {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    return undefined
  }
  const stop = () => stream.getTracks().forEach(track => track.stop())
  signal.addEventListener('abort', stop)
  // 使っている間しか名前を返さないブラウザがあるので、止める前に一覧を取る
  try {
    if (signal.aborted) return undefined
    const devices = await navigator.mediaDevices.enumerateDevices()
    return signal.aborted ? undefined : devices
  } catch {
    return undefined
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
