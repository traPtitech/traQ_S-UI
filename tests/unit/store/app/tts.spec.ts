import { nextTick, ref } from 'vue'

import { createPinia } from 'pinia'

import { useTts } from '/@/store/app/tts'

const isTtsEnabled = ref(false)
const voicePitch = ref<number | string>(1)
const voiceRate = ref<number | string>(1)
const voiceVolume = ref<number | string>(1)
vi.mock('/@/store/app/rtcSettings', () => ({
  useRtcSettings: () => ({
    isTtsEnabled,
    voiceName: ref(''),
    voicePitch,
    voiceRate,
    voiceVolume
  })
}))
vi.mock('/@/lib/apis', () => ({ embeddingOrigin: '' }))
const parse = vi.hoisted(() => vi.fn())
vi.mock('/@/lib/markdown/markdown', () => ({ parse }))
const browser = vi.hoisted(() => ({ isAndroid: vi.fn(), isIOS: vi.fn() }))
vi.mock('/@/lib/dom/browser', () => browser)
vi.mock('/@/lib/tts/format', () => ({ format: (text: string) => text }))

class FakeUtterance extends EventTarget {
  constructor(readonly text: string) {
    super()
  }
}

describe('useTts', () => {
  const spoken: FakeUtterance[] = []
  const texts = () => spoken.map(utterance => utterance.text)
  const synthesis = {
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    getVoices: () => [],
    speaking: true,
    pending: false,
    speak: (utterance: FakeUtterance) => spoken.push(utterance)
  }
  const speech = (text: string) => ({
    channelId: 'channel',
    userDisplayName: 'me',
    text
  })
  const settle = () => vi.advanceTimersByTimeAsync(0)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.stubGlobal('speechSynthesis', synthesis)
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
    parse.mockImplementation(async text => text)
    spoken.length = 0
    isTtsEnabled.value = false
    synthesis.speaking = true
    browser.isAndroid.mockReturnValue(false)
    browser.isIOS.mockReturnValue(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stops reading when turned off, and not before', async () => {
    useTts(createPinia())
    isTtsEnabled.value = true
    await nextTick()
    expect(synthesis.cancel).not.toHaveBeenCalled()

    isTtsEnabled.value = false
    await nextTick()
    expect(synthesis.cancel).toHaveBeenCalledOnce()
  })

  it('reads the messages one by one', async () => {
    const { addQueue } = useTts(createPinia())
    addQueue(speech('1'))
    addQueue(speech('2'))
    await settle()
    expect(texts()).toEqual(['meさん: 1'])

    spoken[0]?.dispatchEvent(new Event('end'))
    await settle()
    expect(texts()).toEqual(['meさん: 1', 'meさん: 2'])
  })

  it('reads only the messages added after it was stopped', async () => {
    const { addQueue, stop } = useTts(createPinia())
    addQueue(speech('1'))
    addQueue(speech('2'))
    await settle()

    // 途中で止めた読み上げの終わりが届かなくても、次を読む
    stop()
    expect(synthesis.cancel).toHaveBeenCalledOnce()
    addQueue(speech('3'))
    addQueue(speech('4'))
    await settle()
    expect(texts()).toEqual(['meさん: 1', 'meさん: 3'])

    // 遅れて届いても、読み終わるのを待っている次のものを読み始めない
    spoken[0]?.dispatchEvent(new Event('error'))
    await settle()
    expect(texts()).toEqual(['meさん: 1', 'meさん: 3'])
    spoken[1]?.dispatchEvent(new Event('end'))
    await settle()
    expect(texts()).toEqual(['meさん: 1', 'meさん: 3', 'meさん: 4'])
  })

  it('does not read a message that was still being parsed when stopped', async () => {
    let finishParsing: (text: string) => void = () => undefined
    parse.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishParsing = resolve
        })
    )
    const { addQueue, stop } = useTts(createPinia())
    addQueue(speech('1'))
    await settle()
    stop()
    addQueue(speech('2'))
    finishParsing('1')
    await settle()

    expect(texts()).toEqual(['meさん: 2'])
  })

  it('reads the next message after one that could not be parsed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    onTestFinished(() => void warn.mockRestore())
    parse.mockRejectedValueOnce(new Error('offline'))
    const { addQueue } = useTts(createPinia())
    addQueue(speech('1'))
    addQueue(speech('2'))
    await settle()

    expect(texts()).toEqual(['meさん: 2'])
  })

  it('reads the next message after one that the browser dropped', async () => {
    synthesis.speaking = false
    const { addQueue } = useTts(createPinia())
    addQueue(speech('1'))
    addQueue(speech('2'))
    await settle()

    expect(texts()).toEqual(['meさん: 1', 'meさん: 2'])
  })

  it.each([
    [['', '', ''], { pitch: 1, rate: 1, volume: 1 }],
    [['0', '1.5', '0'], { pitch: 0, rate: 1.5, volume: 0 }]
  ] as const)(
    'reads with the numbers typed in the settings (%j)',
    async ([pitch, rate, volume], expected) => {
      voicePitch.value = pitch
      voiceRate.value = rate
      voiceVolume.value = volume
      onTestFinished(() => {
        for (const value of [voicePitch, voiceRate, voiceVolume])
          value.value = 1
      })
      const { addQueue } = useTts(createPinia())
      addQueue(speech('1'))
      await settle()

      expect(spoken[0]).toMatchObject(expected)
    }
  )

  it.each([
    ['resumes', false, 1],
    ['does not interrupt', true, 0]
  ])('%s reading now and then (Android: %s)', (_, isAndroid, count) => {
    browser.isAndroid.mockReturnValue(isAndroid)
    useTts(createPinia())

    vi.advanceTimersByTime(5000)

    expect(synthesis.pause).toHaveBeenCalledTimes(count)
    expect(synthesis.resume).toHaveBeenCalledTimes(count)
  })

  it('lets iOS read by reading once in the first gesture after it is turned on', () => {
    browser.isIOS.mockReturnValue(true)
    useTts(createPinia())
    const touch = () => document.dispatchEvent(new Event('touchend'))
    touch()
    expect(texts()).toEqual([])

    isTtsEnabled.value = true
    touch()
    touch()
    expect(texts()).toEqual([''])
  })

  it('does nothing on a browser without speech synthesis', async () => {
    vi.unstubAllGlobals()
    expect('speechSynthesis' in window).toBe(false)
    const { addQueue, stop } = useTts(createPinia())
    addQueue(speech('hi'))
    isTtsEnabled.value = true
    await nextTick()
    isTtsEnabled.value = false
    await nextTick()
    stop()

    expect(() => vi.advanceTimersByTime(10000)).not.toThrow()
  })
})
