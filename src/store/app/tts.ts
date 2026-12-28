import { watch } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import { embeddingOrigin } from '/@/lib/apis'
import { isAndroid, isIOS } from '/@/lib/dom/browser'
import { parse } from '/@/lib/markdown/markdown'
import { onGesture } from '/@/lib/qall/audio'
import { format } from '/@/lib/tts/format'
import { getSpeechSynthesis } from '/@/lib/tts/speechSynthesis'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import type { ChannelId } from '/@/types/entity-ids'

interface Speech {
  channelId: ChannelId
  userDisplayName: string
  text: string
}

const START_SPEED_UP_COUNT = 3
const END_SPEED_UP_COUNT = 10
const MAX_SPEED_RATIO = 2
const MAX_CHAR_COUNT = 140

/** 入力欄で変えた値は文字列で、空のこともある */
const toNumber = (value: number | string) => (value === '' ? 1 : Number(value))

const useTtsPinia = defineStore('ui/tts', () => {
  const speechSynthesis = getSpeechSynthesis()
  if (!speechSynthesis) {
    return {
      addQueue: (_speech: Speech): void => undefined,
      stop: (): void => undefined
    }
  }

  const rtcSettings = useRtcSettings()
  let lastSpeechPromise = Promise.resolve()
  const queue: Speech[] = []
  /** 止めるたびに作り直す。止める前に始めた処理は、続きを読まない */
  let reading = new AbortController()

  const addQueue = (speech: Speech) => {
    queue.push(speech)
    const { signal } = reading
    lastSpeechPromise = lastSpeechPromise
      .then(async () => {
        if (signal.aborted) return
        const next = queue.shift()
        if (next) await speak(next, signal)
      })
      // 読めないメッセージがあっても、次を読む
      .catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[TTS] failed to read a message', e)
      })
  }

  // タブ閉じたときには止める
  window.addEventListener('pagehide', () => {
    stop()
  })

  // ttsが突然死ぬのを回避
  // https://github.com/traPtitech/traQ_S-UI/issues/1017
  // Androidでは、pauseすると読み上げが終わり、終わったことも届かない
  if (!isAndroid()) {
    setInterval(() => {
      speechSynthesis.pause()
      speechSynthesis.resume()
    }, 5000)
  }

  // iOSは、操作の中で一度読み上げるまで、読み上げを捨てる
  if (isIOS()) {
    const stopWaiting = onGesture(() => {
      if (!rtcSettings.isTtsEnabled.value) return
      stopWaiting()
      speechSynthesis.speak(new SpeechSynthesisUtterance(''))
    })
  }

  const getVoiceRate = () => {
    const defaultRate = toNumber(rtcSettings.voiceRate.value)
    const size = queue.length
    const ratio =
      1 +
      (size - START_SPEED_UP_COUNT) /
        (END_SPEED_UP_COUNT - START_SPEED_UP_COUNT)
    return defaultRate * Math.min(Math.max(ratio, 1), MAX_SPEED_RATIO)
  }

  const createUtter = (text: string): SpeechSynthesisUtterance => {
    const utter = new SpeechSynthesisUtterance(text)
    const voice = speechSynthesis
      .getVoices()
      .find(v => v.name === rtcSettings.voiceName.value)
    if (voice) {
      utter.voice = voice
      utter.lang = voice.lang
    }
    utter.pitch = toNumber(rtcSettings.voicePitch.value)
    utter.rate = getVoiceRate()
    utter.volume = toNumber(rtcSettings.voiceVolume.value)
    return utter
  }

  const speak = async (
    { userDisplayName, text }: Speech,
    signal: AbortSignal
  ) => {
    const tokens = await parse(text)
    if (signal.aborted) return
    let formattedText = format(tokens, embeddingOrigin)

    if (formattedText.length > MAX_CHAR_COUNT) {
      formattedText = `${formattedText.slice(0, MAX_CHAR_COUNT)} 。以下略`
    }

    const utter = createUtter(`${userDisplayName}さん: ${formattedText}`)
    speechSynthesis.speak(utter)
    // 捨てられたら、終わったことは届かない
    if (!speechSynthesis.speaking && !speechSynthesis.pending) return

    await new Promise<void>(resolve => {
      const endFunc = (_e: SpeechSynthesisEvent) => {
        utter.removeEventListener('end', endFunc)
        utter.removeEventListener('error', endFunc)
        resolve()
      }

      utter.addEventListener('end', endFunc)
      utter.addEventListener('error', endFunc)
    })
  }

  const stop = () => {
    reading.abort()
    reading = new AbortController()
    queue.splice(0, queue.length)
    // 途中で止めると終わりが届かないことがあるので、待たずに次を読めるようにする
    lastSpeechPromise = Promise.resolve()
    speechSynthesis.cancel()
  }

  watch(rtcSettings.isTtsEnabled, isEnabled => {
    if (!isEnabled) stop()
  })

  return { addQueue, stop }
})

export const useTts = convertToRefsStore(useTtsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTtsPinia, import.meta.hot))
}
