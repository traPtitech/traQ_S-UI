/** スマートフォンのブラウザなどは、画面を共有できない */
export const canShareScreen = () =>
  typeof navigator.mediaDevices?.getDisplayMedia === 'function'

/** 画面を選ばずに閉じただけか。OSが画面の収録を許可していないときも、名前は同じになる */
export const isScreenPickerClosed = (e: unknown) =>
  e instanceof DOMException &&
  (e.name === 'NotAllowedError' || e.name === 'AbortError') &&
  !e.message.includes('denied by system')
