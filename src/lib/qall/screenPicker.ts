/** 画面を選ばずに閉じただけか */
export const isScreenPickerClosed = (e: unknown) =>
  e instanceof DOMException &&
  (e.name === 'NotAllowedError' || e.name === 'AbortError')
