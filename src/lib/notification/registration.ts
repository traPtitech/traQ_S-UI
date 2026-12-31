import { ref } from 'vue'

type RegistrationState =
  'stopped' | 'idle' | 'registering' | 'slow' | 'failed' | 'registered'

interface NotificationDevice {
  register: (signal: AbortSignal) => Promise<void>
  hasSubscription: () => Promise<boolean>
  unsubscribe: () => void
}

export const createNotificationRegistration = (device?: NotificationDevice) => {
  const permission = ref(window.Notification?.permission)
  const registrationState = ref<RegistrationState>('stopped')

  let attempt: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const cancelAttempt = () => {
    attempt?.abort()
    clearTimeout(timer)
  }

  const reset = (state: 'stopped' | 'idle') => {
    cancelAttempt()
    device?.unsubscribe()
    registrationState.value = state
  }

  const syncPermission = () => {
    permission.value = window.Notification?.permission
    if (permission.value === 'granted') return true

    if (registrationState.value !== 'stopped') reset('idle')
    return false
  }

  const register = async (retry: boolean) => {
    if (!device || registrationState.value === 'stopped' || !syncPermission()) {
      return
    }

    cancelAttempt()
    registrationState.value = 'registering'
    attempt = new AbortController()
    const { signal } = attempt

    // PushManager.subscribe の応答が遅い場合も、手動で再試行するまでは結果を利用する
    timer = setTimeout(() => {
      registrationState.value = 'slow'
    }, 15000)

    try {
      await device.register(signal)
      if (signal.aborted || !syncPermission()) return

      clearTimeout(timer)
      registrationState.value = 'registered'
    } catch (error) {
      if (signal.aborted || !syncPermission()) return

      clearTimeout(timer)
      registrationState.value = 'failed'

      // eslint-disable-next-line no-console
      console.warn('[Notification] device registration failed', error)

      if (retry) {
        timer = setTimeout(() => register(false), 5000)
      }
    }
  }

  const refreshPermission = async () => {
    if (!syncPermission() || !device) return
    if (registrationState.value === 'idle') return register(true)
    if (registrationState.value !== 'registered' || !attempt) return

    // 復帰前に権限を取り消して再許可すると、許可済みでも購読が失われている
    const { signal } = attempt

    try {
      const subscribed = await device.hasSubscription()
      if (!subscribed && !signal.aborted) return register(true)
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[Notification] failed to check subscription', error)
    }
  }

  const resume = () =>
    registrationState.value === 'failed' ? register(true) : refreshPermission()

  const requestPermission = async () => {
    const result = await Notification.requestPermission()
    void refreshPermission()
    return result
  }

  const start = () => {
    reset('idle')
    return refreshPermission()
  }

  return {
    permission,
    registrationState,
    requestPermission,
    refreshPermission,
    resume,
    start,
    stop: () => reset('stopped'),
    retryRegistration: () => register(true)
  }
}
