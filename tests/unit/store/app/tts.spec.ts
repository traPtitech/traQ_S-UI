import { nextTick, ref } from 'vue'

import { createPinia } from 'pinia'

import { useTts } from '/@/store/app/tts'

const isTtsEnabled = ref(false)
vi.mock('/@/store/app/rtcSettings', () => ({
  useRtcSettings: () => ({ isTtsEnabled })
}))

describe('useTts', () => {
  const synthesis = { cancel: vi.fn(), pause: vi.fn(), resume: vi.fn() }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    isTtsEnabled.value = false
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stops reading when turned off, and not before', async () => {
    vi.stubGlobal('speechSynthesis', synthesis)
    useTts(createPinia())
    isTtsEnabled.value = true
    await nextTick()
    expect(synthesis.cancel).not.toHaveBeenCalled()

    isTtsEnabled.value = false
    await nextTick()
    expect(synthesis.cancel).toHaveBeenCalledOnce()
  })

  it('does nothing on a browser without speech synthesis', async () => {
    expect('speechSynthesis' in window).toBe(false)
    const { addQueue } = useTts(createPinia())
    addQueue({ channelId: 'channel', userDisplayName: 'me', text: 'hi' })
    isTtsEnabled.value = true
    await nextTick()
    isTtsEnabled.value = false
    await nextTick()

    expect(() => vi.advanceTimersByTime(10000)).not.toThrow()
  })
})
