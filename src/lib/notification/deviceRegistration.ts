import { ref } from 'vue'

import { isAxiosError } from 'axios'

type RegistrationState = 'idle' | 'pending' | 'slow' | 'registered' | 'failed'

const retryDelays = [5000, 30000]

const isRetryable = (error: unknown) => {
  if (!isAxiosError(error)) return true

  const status = error.response?.status
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  )
}

export const createDeviceRegistration = (
  canRegister: () => boolean,
  getToken: (signal: AbortSignal) => Promise<string>,
  register: (token: string, signal: AbortSignal) => Promise<void | 'renew'>,
  onUnavailable?: () => void
) => {
  const state = ref<RegistrationState>('idle')
  let attempt: AbortController | undefined
  let retryable = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let enabled = false

  const checkAvailability = () => {
    if (canRegister()) return true

    stop()
    onUnavailable?.()

    return false
  }

  const run = async (retry = 0, renewed = false): Promise<void> => {
    if (!enabled || !checkAvailability()) return

    clearTimeout(timer)
    attempt?.abort()
    attempt = new AbortController()
    const { signal } = attempt
    state.value = 'pending'

    // 購読が完了しない場合も手動で再試行できるようにし、遅れて届くトークンも受け取る
    timer = setTimeout(() => {
      state.value = 'slow'
    }, 15000)

    try {
      const token = await getToken(signal)
      if (signal.aborted || !checkAvailability()) return

      if (!token) throw new Error('Missing FCM token')

      const result = await register(token, signal)
      if (signal.aborted) return

      if (result === 'renew') {
        if (!renewed) return run(retry, true)

        clearTimeout(timer)
        retryable = false
        state.value = 'failed'

        return
      }

      clearTimeout(timer)
      state.value = 'registered'
    } catch (error) {
      if (signal.aborted) return

      clearTimeout(timer)
      state.value = 'failed'
      // eslint-disable-next-line no-console
      console.warn('[Notification] Device registration failed', error)

      retryable = isRetryable(error)
      if (!retryable) return

      const delay = retryDelays[retry]
      if (delay !== undefined) {
        timer = setTimeout(() => void run(retry + 1, renewed), delay)
      }
    }
  }

  const onOnline = () => {
    if (state.value === 'failed' && retryable) void run()
  }

  const start = () => {
    if (enabled) return

    enabled = true
    window.addEventListener('online', onOnline)
    void run()
  }

  const revalidate = async (isValid: () => Promise<boolean>) => {
    if (state.value !== 'registered' || !attempt) return

    const { signal } = attempt

    try {
      const valid = await isValid()
      if (!signal.aborted && !valid) void run()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[Notification] Registration check failed', error)
    }
  }

  const stop = () => {
    enabled = false
    window.removeEventListener('online', onOnline)
    attempt?.abort()
    clearTimeout(timer)
    state.value = 'idle'
  }

  return { state, start, stop, revalidate, retry: () => void run() }
}
