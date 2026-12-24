/** 読み上げの機能。対応していないブラウザではundefined */
export const getSpeechSynthesis = (): SpeechSynthesis | undefined =>
  'speechSynthesis' in window ? window.speechSynthesis : undefined
